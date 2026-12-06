'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
const {qrPng} = require('./qr.js');
const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const { createSource, nativeProxy } = require('./navigation.js');
const logger = logging.getSDKLogger();
const ids = ['dataReplay','liveStart','stop',
  'lane','service','eta','autoLaunch','pauseInSport',
  'hudCalibrate','hudLeft','hudRight','hudUp','hudDown','hudNarrower','hudWider','hudSmaller','hudLarger','hudReset','phoneOpen','phoneClose'];

function send(message) {
  return new Promise((resolve, reject) => {
    const socket = net.connect('/run/g38-hud/control.sock');
    let response = '';
    socket.setTimeout(1800, () => socket.destroy(Error('后台响应超时')));
    socket.setEncoding('utf8');
    socket.once('error', reject);
    socket.once('connect', () => socket.write(JSON.stringify(message) + '\n'));
    socket.on('data', chunk => {
      response += chunk;
      if (response.length > 8192) socket.destroy(Error('后台响应无效'));
      if (response.indexOf('\n') < 0) return;
      socket.destroy();
      try {
        const value = JSON.parse(response);
        if (value.error) reject(Error(value.error));
        else resolve(value);
      } catch (error) { reject(error); }
    });
    socket.once('end', () => reject(Error('后台中断')));
  });
}

class G38App extends OnlineApp {
  constructor() {
    super();
    this.buttons = {};
    this.lastPress = {};
    this.pending = false;
    this.ready = false;
    this.navigation = createSource(nativeProxy, stage => {
      if (this.navigationStage === stage) return;
      // Keep repeated lifecycle messages out of DLT.
      const now = Date.now();
      if (this.navigationStageLog && this.navigationStageLog[stage] &&
          now - this.navigationStageLog[stage] < 10000) return;
      this.navigationStage = stage;
      this.navigationStageLog = Object.assign(this.navigationStageLog || {}, { [stage]:now });
      logger.info('G38 navigation stage: ' + stage);
    });
    this.on('initialized', () => {
      this.setup().catch(error => logger.error('G38 setup failed: ' + error.message));
    });
    this.on('entryPointExecute', uuid => {
      this.pendingEntry = uuid;
      if (this.ready) this.openPage();
    });
    this.on('changeVisibility', data => {
      if (data && data.visible === false) this.setVisible(false);
    });
    this.on('shutdown', () => {
      clearInterval(this.poll);
      clearInterval(this.autoNavigationPoll);
      this.autoNavigationPoll = null;
      clearInterval(this.drivingModePoll);
      this.drivingModePoll = null;
      const lease = this.navigationLease;
      this.stopNavigation();
      const stop = lease ? send({op:'endLive',lease}).catch(() => {}) : Promise.resolve();
      stop.then(() => this.destroyBundles()).catch(() => {}).then(() => process.exit(0));
    });
    this.on('error', error => logger.warn('G38 app: ' + error.message));
  }

  async setup() {
    const rhmi = this.rhmiApplication;
    if (!rhmi) {
      logger.warn('G38 started without RHMI');
      await this.initialized();
      this.monitorNavigation();
      return;
    }

    const pageName = 'ST_OnlineApps_G38Hud';
    const page = rhmi.getByName(pageName);
    if (!page) throw Error('Missing HUD page: ' + pageName);
    this.statusLabel = rhmi.getByName('hudStatus');
    this.phoneQr = rhmi.getByName('hudPhoneQr');
    await page.updateResources();
    page.on('visible', event => {
      this.setVisible(!!event && [true, 1, '1', 'true'].indexOf(event.visible) >= 0);
    });

    const descriptions = this.appDescription.application.entryPoints;
    const ep = this.getEntryPoints().find(entry =>
      descriptions.some(description => description.uuid === entry.getDescription().uuid));
    if (!ep) throw Error('G38 entry point unavailable');
    this.entryUuid = ep.getDescription().uuid;
    await ep.init();
    await rhmi.mapEntryState(this.entryUuid, page);
    await ep.setAvailability('ENABLED');

    const data = this.getVisibilityData && this.getVisibilityData();
    const reason = (data && data.reason) || this.startReason;
    const foreground = ['ENTRY_POINT','LUM','BOOKMARK','START_WIDGET','TRIGGER_HMI','SPEECH_COMMAND'].indexOf(reason) >= 0;
    if (foreground) this.registerActive();
    await this.initialized();
    this.ready = true;
    this.monitorNavigation();

    const actionById = {};
    ids.forEach(id => {
      const button = rhmi.getByName('hud_' + id);
      if (!button) {
        logger.warn('G38 missing control: ' + id);
        return;
      }
      this.buttons[id] = button;
      if (typeof button.getId === 'function') actionById[Number(button.getId())] = id;
      button.on('action', () => this.press(id));
    });
    rhmi.on('userEvent', event => {
      const id = event && event.eventType === 'ACTION' && actionById[Number(event.sourceId)];
      if (id) this.press(id);
    });
    rhmi.on('restoreHmi', () => this.refresh({op:'status'}));
    const last = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
    if (this.pendingEntry || foreground) {
      this.pendingEntry = this.pendingEntry || last || this.entryUuid;
      await this.openPage();
    }
  }

  press(id) {
    const now = Date.now();
    if (now - (this.lastPress[id] || 0) < 400) return;
    this.lastPress[id] = now;
    this.refresh({op:'press',id});
  }

  monitorNavigation() {
    let checkingDrivingMode = false;
    const syncDrivingMode = async () => {
      if (checkingDrivingMode) return;
      checkingDrivingMode = true;
      try {
        const sport = await this.navigation.readSportMode();
        if (typeof sport === 'boolean' && this.drivingModePoll) await send({op:'sportMode',sport});
        this.drivingModeError = null;
      } catch (error) {
        if (this.drivingModeError !== error.message) logger.warn('G38 driving mode: ' + error.message);
        this.drivingModeError = error.message;
      } finally {
        checkingDrivingMode = false;
      }
    };
    this.drivingModePoll = setInterval(syncDrivingMode,1000);
    syncDrivingMode();
    const pump = async () => {
      if (this.navigationBusy || this.navigationLease) return;
      this.navigationBusy = true;
      try {
        const state = await send({op:'autoProbe'});
        if (!state.enabled || this.navigationLease || !this.autoNavigationPoll) return;
        let data;
        try {
          data = await this.navigation.read();
        } catch (error) {
          data = {active:false,reason:'state-unavailable',detail:error.message};
        }
        if (!this.navigationLease && this.autoNavigationPoll) await send({op:'autoNav',data});
      } catch (_) {
        // The capture service can still be starting or restarting.
      } finally {
        this.navigationBusy = false;
      }
    };
    this.autoNavigationPoll = setInterval(pump,1500);
    pump();
  }

  startNavigation(lease) {
    clearInterval(this.navigationPoll);
    this.navigation.reset();
    this.navigationLease = lease;
    const pump = async () => {
      if (this.navigationBusy || this.navigationLease !== lease || this.visible !== false ||
          Date.now() < this.hiddenAt + 1800) return;
      this.navigationBusy = true;
      try {
        const permit = await send({op:'hudPermit',lease});
        if ((!permit.allowed && !permit.suspended) || this.navigationLease !== lease || this.visible !== false ||
            Date.now() < this.hiddenAt + 1800) return;
        let data, unavailable = false;
        try {
          data = await this.navigation.read();
          this.lastNavigationError = null;
        } catch (error) {
          unavailable = true;
          if (this.lastNavigationError !== error.message) {
            logger.warn('G38 navigation: ' + error.message);
            this.lastNavigationError = error.message;
          }
        }
        if (this.navigationLease === lease && this.visible === false &&
            Date.now() >= this.hiddenAt + 1800) {
          await send({op:'nav',lease,data,unavailable});
        }
      } catch (error) {
        if (this.navigationLease === lease && error.message === '导航会话已结束') this.stopNavigation();
      } finally {
        this.navigationBusy = false;
      }
    };
    this.navigationPoll = setInterval(pump,1000);
  }

  stopNavigation() {
    const hadLease = Boolean(this.navigationLease);
    clearInterval(this.navigationPoll);
    this.navigationLease = null;
    if (hadLease && this.visible === false && typeof this.registerInactive === 'function') {
      Promise.resolve().then(() => this.registerInactive()).catch(() => {});
    }
  }

  async openPage() {
    const uuid = this.pendingEntry;
    if (!uuid || uuid !== this.entryUuid) return;
    this.pendingEntry = null;
    this.setVisible(true);
    try {
      await this.rhmiApplication.openEntryState(uuid);
    } catch (error) {
      try {
        await this.rhmiApplication.openState('ST_OnlineApps_G38Hud');
      } catch (fallback) {
        logger.error('G38 could not open page: ' + error.message + ' / ' + fallback.message);
      }
    }
  }

  setVisible(visible) {
    if (!this.ready || this.visible === visible) return;
    this.visible = visible;
    if (!visible) this.hiddenAt = Date.now();
    clearInterval(this.poll);
    const methods = visible ? ['registerActive','registerHmiVisible'] :
      this.navigationLease ? ['unregisterHmiVisible'] : ['unregisterHmiVisible','registerInactive'];
    methods.forEach(method => {
      if (typeof this[method] === 'function') {
        Promise.resolve().then(() => this[method]()).catch(error => logger.warn('G38 ' + method + ': ' + error.message));
      }
    });
    if (visible) {
      this.refresh({op:'status'});
      this.poll = setInterval(() => this.refresh({op:'status'}), 2000);
    }
  }

  async setPhoneQr(url) {
    if (!this.phoneQr || (url || null) === this.phoneQrUrl) return;
    const bundle = this.rhmiApplication.getResourceBundle();
    const old = this.phoneQrFile;
    if (url) {
      if (!this.phoneQrDirectory) {
        this.phoneQrDirectory = fs.mkdtempSync('/dev/shm/g38-phone-');
        fs.chmodSync(this.phoneQrDirectory,0o755);
      }
      const file = path.join(this.phoneQrDirectory,'qr-'+Date.now()+'.png');
      fs.writeFileSync(file,qrPng(url,276).png,{mode:0o644,flag:'wx'});
      fs.chmodSync(file,0o644);
      try {
        await bundle.createResourceHandles([file]);
        await this.phoneQr.setValue(0,'Graphic',file,'ResourceId');
        await this.phoneQr.setVisible(true);
      } catch (error) {
        try { await bundle.destroyResourceHandles([file]); } catch (_) {}
        fs.unlinkSync(file);
        throw error;
      }
      this.phoneQrFile=file;
    } else {
      await this.phoneQr.setVisible(false);
      this.phoneQrFile=null;
    }
    this.phoneQrUrl=url || null;
    if (old) {
      await this.rhmiApplication.flush();
      try { await bundle.destroyResourceHandles([old]); } catch (_) {}
      try { fs.unlinkSync(old); } catch (_) {}
    }
    if (!url && this.phoneQrDirectory) {
      fs.rmdirSync(this.phoneQrDirectory);
      this.phoneQrDirectory=null;
    }
  }

  async refresh(action) {
    if (!this.statusLabel) return;
    if (this.pending) {
      if (action.op === 'press') this.queuedAction = action;
      return;
    }
    this.pending = true;
    try {
      const result = await send(action);
      if (action.id === 'liveStart') {
        if (!result.lease) throw Error('请先更新 BMW 导航 HUD 后台服务');
        this.startNavigation(result.lease);
      } else if (action.op === 'press' && this.navigationLease && !result.live) {
        this.stopNavigation();
      }
      await this.statusLabel.setValue(0,'Text',result.status,'Text');
      await this.setPhoneQr(result.phoneUrl);
      const entries = new Map(result.rows.map(row => [row.id,row.label]));
      await Promise.all(ids.map(async id => {
        const button = this.buttons[id];
        if (!button) return;
        const visible = entries.has(id);
        if (visible) await button.setValue(0,'Text',entries.get(id),'Text');
        await button.setVisible(visible);
      }));
      await this.rhmiApplication.flush();
    } catch (error) {
      try {
        const text = ['ENOENT','ECONNREFUSED','EACCES'].indexOf(error.code) >= 0
          ? '取帧服务未连接' : error.message;
        await this.statusLabel.setValue(0,'Text',text,'Text');
        await this.rhmiApplication.flush();
      } catch (e) { logger.warn('G38 status: ' + e.message); }
    } finally {
      this.pending = false;
      if (this.queuedAction) {
        const next = this.queuedAction;
        this.queuedAction = null;
        this.refresh(next);
      }
    }
  }
}

const app = new G38App();
app.start().catch(error => logger.error('G38 start failed: ' + error.message));
