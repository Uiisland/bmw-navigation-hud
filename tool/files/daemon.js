'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const { createHudRuntime } = require('./g38HudRuntime.cjs');
const { createHudControls } = require('./g38HudControls.cjs');
const { createHudLayers, calibrationMs } = require('./g38HudLayers.cjs');
const { createHudVideo, makeAtlas } = require('./g38HudVideo.cjs');
const { cropAtlas } = require('./g38SecondMap.cjs');
const { createHudPerformance, elapsedMs } = require('./g38HudPerformance.cjs');
const { createJunctionMatte } = require('./g38JunctionMatte.cjs');
const { createPhoneCalibration, shareCapture } = require('./g38PhoneCalibration.cjs');
const { createMenu } = require('./g38HudMenu.cjs');
const { DEFAULT_CROPS } = require('./g38HudSettings.cjs');
const { render, laneImage } = require('./g38HudData.cjs');
const samples = require('./nav-replay.json');

const runtimeDir = '/run/g38-hud';
const socketPath = path.join(runtimeDir, 'control.sock');
const stockHudScenes = new Set([0x01000200, 0x01000201, 0x01000210, 0x01000211]);
const slotStatusMaxAge = 2000;
const sportStatus = 'Sport 模式 · HUD 已暂停';

function stockHudInUse(status) {
  if (typeof status !== 'string') return null;
  let observed = false;
  const rows = /^\s*slot 0x[0-9a-f]+ status \d+:([^\r\n]*)/gim;
  let slot;
  while ((slot = rows.exec(status))) {
    const entries = /\b0x([0-9a-f]+) class \d+ map (\d+)\b/gi;
    let entry;
    while ((entry = entries.exec(slot[1]))) {
      observed = true;
      if (Number(entry[2]) !== 0 && stockHudScenes.has(parseInt(entry[1],16))) return true;
    }
  }
  return observed ? false : null;
}

function createRenderer() {
  let client = null;
  return {
    connect(onStatus, onDisconnect) {
      const file = [
        '/var/opt/cluster-render/current/cluster_render_client.js',
        '/var/opt/cluster-render/cluster_render_client.js'
      ].find(candidate => fs.existsSync(candidate));
      if (!file) throw Error('找不到 cluster-render 客户端');
      const { ClusterRender } = require(file);
      client = new ClusterRender('g38_hud');
      if (onStatus) client.on('status', onStatus);
      if (onDisconnect) client.on('disconnected', onDisconnect);
      client.connect();
    },
    close() {
      if (client) client.close();
      client = null;
    },
    image(options) { return client.image(options); },
    video(options) { return client.video(options); },
    frame(ref, atlas, id) { return client.frame(ref,atlas,id); },
    status() { if (client) client.status(); },
    pixels(ref, area, bytes) { return client.pixels(ref, area, bytes); },
    drop(ref) { if (client) client.drop(ref); }
  };
}

function makeTestMap() {
  const width=544, height=240, mapWidth=210;
  const map=fs.readFileSync(path.join(__dirname,'replay-junction.rgba'));
  const rgb=Buffer.alloc(width*height*3);
  for (let y=0;y<height;y++) {
    for (let x=0;x<width;x++) {
      const mapX=Math.max(0,Math.min(143,Math.floor((x-(width-mapWidth)/2)*144/mapWidth)));
      const src=(Math.floor(y*164/height)*144+mapX)*4;
      const dst=(y*width+x)*3;
      rgb[dst]=map[src]; rgb[dst+1]=map[src+1]; rgb[dst+2]=map[src+2];
    }
  }
  const atlas=Buffer.alloc(width*height*3/2);
  makeAtlas(rgb,width,height,atlas);
  return atlas;
}

function createController(deps) {
  const renderer = deps.renderer;
  const now = deps.now || Date.now;
  let run = null;
  const video = createHudVideo(renderer,800,480,error => stop('HUD 视频发送失败 · ' + error.message));
  let output = renderer;
  const hud = createHudLayers({
    image: options => output.image(options),
    pixels: (ref,area,bytes) => output.pixels(ref,area,bytes),
    drop: ref => output.drop(ref)
  }, 800, 480);
  let calibration = null;
  let message = '等待 BMW 导航 HUD 后台应用启动';
  let autoPaused = false;
  let drivingInSport = false;
  let sportMode = false;
  // Route state outlives the HUD lease and temporary data/capture outages.
  let protocolLanesSeen = false;
  const performance = createHudPerformance(() => stop('HUD 性能测试完成','completed'));
  let performanceInput, matte;

  function secondImage() {
    const image = deps.secondMap && deps.secondMap.image(controls.snapshot().secondMap);
    if (image) return hud.show('junction', Object.assign(image,{expiresAt:Date.now()+1500}));
    else hud.clear('junction');
    return Boolean(image);
  }

  function testSecondImage(test) {
    const counts = test.counts;
    counts.replayedFrames++;
    try {
      const cropStart = process.hrtime();
      const image = cropAtlas(performanceInput.atlas,test.roi);
      test.timing.crop.push(elapsedMs(cropStart));
      if (test.mode === 'formatted') {
        const start = process.hrtime();
        if (!matte) matte = createJunctionMatte(image.width,image.height);
        matte(new Uint8ClampedArray(image.rgba.buffer,image.rgba.byteOffset,image.rgba.byteLength));
        test.timing.format.push(elapsedMs(start));
      }
      counts.processedFrames++;
      const queued = process.hrtime();
      const shown = hud.show('junction',Object.assign(image,{expiresAt:Date.now()+1500}));
      if (shown) {
        counts.queuedFrames++;
        video.measureJunction(image.rgba,(composeMs,submitMs,accepted) =>
          performance.submitted(test,queued,composeMs,submitMs,accepted));
      }
      return shown;
    } catch (error) {
      counts.frameErrors++;
      throw error;
    }
  }
  const frameHd = {width:1920,height:720};
  const runtime = createHudRuntime(Object.assign({}, frameHd, {
    externalJunction:true, hud, now,
    state: () => ({
      amapMainVisible: run !== null,
      navigationActive: Boolean(run && run.routeActive),
      protocolLane: protocolLanesSeen,
      showJunction: Boolean(run && run.showJunction)
    }),
    laneMatcher: require('./hudPresenceMatcher.js'),
    laneMatte: require('./laneMatte.js'),
    serviceDetector: require('./serviceDetector.js')
  }));
  const controls = createHudControls(deps.settingsFile, runtime);
  function phoneSettings() {
    return Object.assign(controls.snapshot(),{defaults:DEFAULT_CROPS});
  }
  const phone = createPhoneCalibration({capture:deps.capture,secondMap:deps.secondMap,
    performance:{
      report:performance.report,
      stop(reason) {
        if (performance.current()) stop('HUD 性能测试已结束',reason);
        performanceInput=null;
        performance.reset();
      },
      command(action) {
        if (action==='reset' || action==='stop') {
          if (performance.current()) stop('HUD 性能测试已结束','stopped');
          if (action==='reset') {
            performance.reset();
            performanceInput=null;
          }
          return;
        }
        startPerformance(action);
      }
    },
    settings:phoneSettings,save(value) { controls.savePhone(value); return phoneSettings(); }});

  function stop(text, performanceReason) {
    const active = run;
    run = null;
    if (active && active.performance) {
      performance.stop(performanceReason || 'interrupted');
      matte=null;
    }
    if (calibration) clearTimeout(calibration);
    calibration = null;

    if (active) {
      clearTimeout(active.end);
      clearInterval(active.refresh);
      clearInterval(active.slotPoll); clearInterval(active.mapRefresh);
      clearTimeout(active.stale);
      if (active.capture) active.capture.close();
    }
    runtime.reset();
    hud.clearAll();
    video.close();
    output = renderer;
    renderer.close();
    message = text || '待机';
  }

  function startPerformance(mode) {
    if (sportMode) throw Error('请退出 Sport 模式后开始测试');
    if (performance.current()) throw Error('已有一轮测试正在进行');
    if (!performanceInput) {
      const snapshot=deps.secondMap && deps.secondMap.snapshot && deps.secondMap.snapshot();
      performanceInput={type:snapshot ? 'carplaySnapshot' : 'builtInSample',
        atlas:snapshot || makeTestMap()};
    }
    startLive();
    const active=run;
    active.performance=true;
    try {
      performance.start(mode,controls.snapshot().secondMap,performanceInput.type);
      requestHudPermit({lease:active.lease});
      if (run!==active) throw Error(message);
      const refresh=()=>{
        const test=performance.current();
        if (!canUseHud(active)) {
          test.counts.waitingForRenderer++;
          return;
        }
        try { testSecondImage(test); }
        catch (_) { stop('HUD 性能测试取帧失败','frameError'); }
      };
      active.mapRefresh=setInterval(refresh,250);
      refresh();
      message='HUD 停车性能测试';
    } catch(error) {
      stop('HUD 性能测试未能启动','startError');
      throw error;
    }
  }

  function startReplay() {
    if (sportMode) return;
    stop();
    const map = {width:144,height:164,reusePixels:true,
      rgba:fs.readFileSync(path.join(__dirname, 'replay-junction.rgba'))};
    const lanes = laneImage([{follow:['left'],other:[],highlight:true},
      {follow:['left'],other:['straight'],highlight:true}, {follow:[],other:['straight']}]);
    const active = run = {};
    const started = now();
    const frameMs = 15000;
    const show = () => {
      try {
        const index = Math.floor((now() - started) / frameMs);
        if (!samples[index]) return stop('导航布局回放已完成');
        const mapVisible = index % 2 === 1;
        render(hud, samples[index], controls.snapshot(), true, mapVisible);
        const expiresAt = Date.now() + 3500;
        hud.show('lane', Object.assign({}, lanes, {expiresAt}));
        if (mapVisible) hud.show('junction', Object.assign({}, map, {expiresAt}));
        else hud.clear('junction');
        message = '模拟布局回放 · ' + (index + 1) + '/' + samples.length;
      } catch (error) {
        stop('回放失败 · ' + error.message.slice(0, 65));
      }
    };
    try {
      renderer.connect();
      active.refresh = setInterval(show, 1000);
      active.end = setTimeout(() => stop('导航布局回放已完成'), samples.length * frameMs);
      show();
    } catch (error) {
      stop('回放失败 · ' + error.message.slice(0, 65));
    }
  }

  function showCalibration() {
    if (sportMode) return;
    try {
      if (!calibration) renderer.connect();
      clearTimeout(calibration);
      calibration = setTimeout(() => stop('HUD 校准已结束'), calibrationMs);
      if (!hud.showCalibration()) throw Error('无法显示 HUD 校准框');
      message = '将白框调到 HUD 可见范围内';
    } catch (error) {
      stop('HUD 校准失败');
      throw error;
    }
  }

  function startLive(automatic = false) {
    stop();
    run = { lease:crypto.randomBytes(16).toString('hex'), automatic };
    output = video;
    message = '已准备 · 请返回 CarPlay 导航';
  }

  function autoEnabled() {
    return controls.snapshot().autoLaunch && !calibration && (!run || run.automatic);
  }

  function acceptAutoNavigation(data) {
    if (!autoEnabled() || !data) return;
    if (data.active !== true) {
      if (data.reason === 'inactive') {
        protocolLanesSeen = false;
        autoPaused = false;
        if (run) stop('导航已结束 · 自动投屏待机');
        else message = '自动投屏待机 · 等待 CarPlay 导航';
      } else if (data.reason === 'state-unavailable') {
        const status = '自动投屏等待车机接口 · ' + String(data.detail || '等待导航状态').slice(0,70);
        if (run) stop(status);
        else message = status;
      }
      return;
    }
    if (sportMode || autoPaused) return;
    if (!run) startLive(true);
    const active = run;
    const request = {lease:active.lease, data};
    requestHudPermit(request);
    if (run === active) acceptNavigation(request);
  }

  function requireLive(request) {
    if (!run || !run.lease || run.lease !== request.lease) throw Error('导航会话已结束');
    return run;
  }

  function canUseHud(active) {
    return !sportMode && Number.isFinite(active.slotCheckedAt) && now() - active.slotCheckedAt < slotStatusMaxAge;
  }

  function requestHudPermit(request) {
    const active = requireLive(request);
    if (sportMode) return { allowed:false, suspended:true };
    if (!active.connected) {
      const statusLost = () => {
        if (run !== active || sportMode) return;
        if (active.slotCheckedAt !== undefined) stop('HUD 状态已中断 · 已停止实时投屏');
        else message = '等待车机返回 HUD 图层状态';
      };
      const check = () => {
        if (run !== active) return;
        if (active.slotCheckedAt !== undefined && !canUseHud(active)) return statusLost();
        try {
          renderer.status();
        } catch (error) {
          stop('无法读取 HUD 图层状态 · 已停止实时投屏');
        }
      };
      message = '等待车机返回 HUD 图层状态';
      try {
        renderer.connect(status => {
          if (run !== active) return;
          const stock = stockHudInUse(status);
          if (stock === null) statusLost();
          else active.slotCheckedAt = now();
        }, statusLost);
        if (run === active) {
          active.connected = true;
          active.slotPoll = setInterval(check,500);
          check();
        }
      } catch (error) {
        stop('HUD 图层监测启动失败 · ' + error.message.slice(0,65));
      }
    }
    return { allowed: run === active && canUseHud(active) };
  }

  function clearRoute(active, reason) {
    const hadRoute = active.routeActive || active.capture;
    if (active.capture) active.capture.close();
    active.capture = null;
    active.routeActive = active.showJunction = active.protocolLane = false;
    clearInterval(active.mapRefresh); active.mapRefresh=null;
    active.turn = active.exit = null;
    if (hadRoute) {
      runtime.reset();
      hud.clearAll();
    }
    message = reason;
  }

  function updateSportPause(pauseInSport) {
    const sport = drivingInSport && pauseInSport;
    if (sport === sportMode) return;
    sportMode = sport;
    if (!sport) {
      message = run ? '等待实时导航数据' : '待机';
      return;
    }
    if (!run || !run.lease || run.performance) {
      stop(sportStatus);
      return;
    }
    // Keep the manual or automatic lease so the same route can resume.
    clearTimeout(run.stale);
    clearInterval(run.slotPoll);
    run.connected = false;
    run.slotCheckedAt = undefined;
    clearRoute(run, sportStatus);
    video.close();
    renderer.close();
  }

  function updateJunction(active, turn, trip) {
    const distance = turn && turn.distance && turn.distance.metres;
    const valid = Number.isFinite(distance) && distance >= 0;
    const near = valid && turn.needsJunction === true && distance <= 150;
    const remaining = trip && trip.remaining && trip.remaining.progressMetres;
    const next = turn && turn.distance && turn.distance.progressMetres;
    const previous = active.turn;
    if (near) {
      active.exit = null;
    } else if (!active.exit && previous && previous.near && previous.distance <= 50 &&
        (!valid || turn.key !== previous.key || distance > previous.distance + 20 || !turn.needsJunction)) {
      const crossing = Number.isFinite(previous.remaining) ? previous.remaining-previous.distance : null;
      active.exit = { remaining:Number.isFinite(crossing) && Number.isFinite(remaining) ?
        Math.min(remaining,crossing) : remaining, next };
    }
    const exit = active.exit;
    if (exit) {
      if (Number.isFinite(remaining)) {
        if (!Number.isFinite(exit.remaining) || (previous && Number.isFinite(previous.remaining) &&
            remaining > previous.remaining + 20)) exit.remaining = remaining;
        if (exit.remaining - remaining >= 50) active.exit = null;
      }
      if (Number.isFinite(next)) {
        // A newly selected maneuver can reset its countdown at any distance.
        if (!Number.isFinite(exit.next) || (previous && next > previous.next + 20) ||
            (previous && previous.key !== turn.key && Math.abs(previous.next-next) > 20)) exit.next = next;
        if (exit.next-next >= 50) active.exit = null;
      }
    }
    active.showJunction = Boolean(near || active.exit);
    active.turn = valid ? { key:turn.key, distance, next, remaining, near } : null;
  }

  function acceptNavigation(request) {
    const active = requireLive(request);
    const data = request.data;
    const ended = data && data.reason === 'inactive' && data.active === false;
    if (ended) protocolLanesSeen = false;
    const protocol = data && data.active === true && laneImage(data.lanes);
    if (protocol) protocolLanesSeen = true;
    if (sportMode) return;
    if (!ended && !canUseHud(active)) return;
    clearTimeout(active.stale);
    active.stale = setTimeout(() => {
      if (run !== active) return;
      if (active.automatic) stop('自动投屏待机 · 等待后台导航数据');
      else clearRoute(active,message);
    }, 4200);
    if (!data || data.active !== true) {
      const reason = data && data.reason === 'stabilizing' ? 'CarPlay 路线已激活 · 等待稳定' :
        data && data.reason === 'state-unavailable' ? 'CarPlay 状态 · ' + String(data.detail || '等待有效值').slice(0,55) :
        request.unavailable ? '车机 CarPlay 状态接口未响应' : 'CarPlay 未报告正在导航';
      clearRoute(active, reason);
      return;
    }
    const probe = data.laneProbe;
    if (probe) {
      const labels = {unavailable:'查询未响应',rejected:'查询被拒绝',empty:'路线事件为空',
        'events-only':'有路线事件，未见逐车道字段',candidate:'车道字段 '+probe.fields.slice(0,2).join(' / ')};
      active.laneDiagnostic = labels[probe.state];
      if (probe.state === 'candidate') active.lastLaneDiagnostic=active.laneDiagnostic;
    }
    active.routeActive = true;
    const value = Object.assign({}, data.turn, data.trip);
    const settings=controls.snapshot();
    const showProtocol = settings.show.lane && protocol;
    if (!settings.show.lane) hud.clear('lane');
    active.protocolLane=Boolean(showProtocol);
    if (showProtocol) hud.show('lane',Object.assign({},protocol,{expiresAt:Date.now()+3500}));
    const drawNavigation = () => render(hud, active.navValue, controls.snapshot(), false, active.hasMap);
    active.navValue = value;
    updateJunction(active,data.turn,data.trip);
    if (active.showJunction && !active.mapRefresh) {
      const refresh = () => {
        if (run === active && active.showJunction) {
          const hadMap = active.hasMap;
          try { active.hasMap = secondImage(); } catch (_) { hud.clear('junction'); active.hasMap=false; }
          if (hadMap !== active.hasMap) drawNavigation();
        }
      };
      active.mapRefresh = setInterval(refresh,250);
      refresh();
    } else if (!active.showJunction) {
      clearInterval(active.mapRefresh); active.mapRefresh=null; active.hasMap=false; hud.clear('junction');
    }
    drawNavigation();
    const fields = [data.turn && '引导',
      value.remaining && '剩余距离',
      value.duration && '剩余时间', value.eta && 'ETA'].filter(Boolean);
    const details = fields.length ? fields.join(' · ') : '等待行程数据';
    message = fields.length ? '实时数据 · ' + details :
        data.events === 'unavailable' ? '导航中 · 路线事件接口未响应' : '导航中 · 路线事件没有可显示字段';
    if (active.protocolLane) message += ' · 协议车道';
    else if (protocolLanesSeen) message += ' · 本次导航仅用车道数据';
    if (active.showJunction && !active.hasMap && deps.secondMap) message += ' · ' + deps.secondMap.status();
    if (!active.capture && (active.retryCaptureAt || 0) <= now()) {
      const failed = () => {
        if (run !== active) return;
        active.capture = null;
        active.retryCaptureAt = now() + 5000;
        runtime.reset();
        message += ' · 中控画面暂不可用';
      };
      try {
        active.capture = deps.capture(frameHd, bytes => {
          if (run !== active || !active.routeActive) return;
          try {
            runtime.push(bytes);
          } catch (error) {
            if (active.capture) active.capture.close();
            failed();
          }
        },failed,() => {});
      } catch (error) {
        failed();
      }
    }
  }

  const menu = createMenu(Object.assign({}, controls, {
    calibrating: () => Boolean(calibration),
    startCalibration() {
      if (sportMode) return;
      stop();
      showCalibration();
    },
    applyPlacement(placement) {
      controls.setPlacement(placement);
      showCalibration();
    }
  }));

  return {
    stop,
    close() {
      phone.close();
      stop();
    },
    request(request) {
      if (request.op === 'press') {
        if (request.id === 'dataReplay') startReplay();
        else if (request.id === 'liveStart') startLive();
        else if (request.id === 'stop') {
          autoPaused = true;
          stop('已停止 · 下次导航可自动投屏');
        }
        else if (request.id === 'autoLaunch') {
          const enabled = controls.toggleAutoLaunch();
          autoPaused = false;
          if (run && run.automatic && !enabled) stop('自动投屏已关闭');
          else if (!run && !calibration) message = enabled ? '自动投屏已开启' : '自动投屏已关闭';
        }
        else if (request.id === 'pauseInSport') {
          updateSportPause(controls.togglePauseInSport().pauseInSport);
        }
        else if (request.id === 'phoneOpen') phone.open();
        else if (request.id === 'phoneClose') phone.close();
        else {
          if (run && !run.lease) stop('设置已更新，投屏已停止');
          menu.press(request.id);
        }
      } else if (request.op === 'autoProbe') {
        return {enabled:autoEnabled()};
      } else if (request.op === 'sportMode') {
        if (typeof request.sport === 'boolean' && request.sport !== drivingInSport) {
          drivingInSport = request.sport;
          updateSportPause(controls.snapshot().pauseInSport);
        }
        return {ok:true};
      } else if (request.op === 'autoNav') {
        acceptAutoNavigation(request.data);
        return {ok:true};
      } else if (request.op === 'hudPermit') {
        return requestHudPermit(request);
      } else if (request.op === 'nav') {
        acceptNavigation(request);
        return { ok:true };
      } else if (request.op === 'endLive') {
        if (run && run.lease && run.lease === request.lease) stop('已停止');
        return { ok:true };
      } else if (request.op !== 'status') throw Error('Unknown command');
      const pairing = phone.info();
      const settings = controls.snapshot();
      return {
        status: pairing ? pairing.status : sportMode ? sportStatus : run && !protocolLanesSeen && run.laneDiagnostic
          ? '车道探测 · '+(run.lastLaneDiagnostic || run.laneDiagnostic) : message,
        phoneUrl:pairing && pairing.url,
        rows: [pairing ? {id:'phoneClose',label:'关闭手机设置'} : {id:'phoneOpen',label:'手机扫码设置选区'},
          {id:'dataReplay',label:'回放模拟导航布局'},
          {id:'liveStart',label:'启动实时导航 HUD'},
          {id:'stop',label:'停止投屏'}, {id:'autoLaunch',label:'随 CarPlay 导航自动投屏 ' +
            (settings.autoLaunch ? '✓' : '✗')},
          {id:'pauseInSport',label:'Sport 模式暂停 HUD · ' + (settings.pauseInSport ? '开' : '关')}].concat(pairing ? [] : menu.rows()),
        active: run !== null || calibration !== null,
        live: Boolean(run && run.lease),
        lease: request.id === 'liveStart' && run ? run.lease : undefined
      };
    }
  };
}

function openCapture(size, write, fail, ready) {
  const dir = fs.mkdtempSync(path.join(runtimeDir, 'cap-'));
  const fifo = path.join(dir, 'frames');
  let child, fd, timer, closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    if (child) child.kill('SIGTERM');
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(fifo)) fs.unlinkSync(fifo);
    fs.rmdirSync(dir);
  }
  function failed() {
    if (closed) return;
    try { close(); } finally { fail(); }
  }
  try {
    cp.execFileSync('/usr/bin/mkfifo', ['-m', '600', fifo], {timeout: 2000});
    fd = fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    child = cp.spawn('/usr/bin/winston-grabber', [
      '--screen=center', '--geometry=' + size.width + 'x' + size.height,
      '--fps=4', '--num-frames=0', '--pipeline=rgb,file', fifo
    ], {env:Object.assign({}, process.env, {XDG_RUNTIME_DIR:'/run/wayland'}),stdio:'ignore'});
    child.once('error', failed);
    child.once('exit', failed);
    const bytes = Buffer.alloc(512 * 1024);
    let countBytes = 0;
    let lastFrameAt = Date.now();
    const frameBytes = size.width * size.height * 4;
    timer = setInterval(() => {
      try {
        for (let reads = 0; reads < 64 && !closed; reads++) {
          let count;
          try { count = fs.readSync(fd, bytes, 0, bytes.length, null); }
          catch (error) {
            if (error.code === 'EAGAIN' || error.code === 'EWOULDBLOCK') break;
            throw error;
          }
          if (!count) break;
          let offset = 0;
          while (offset < count && !closed) {
            const length = Math.min(count-offset,frameBytes-countBytes);
            write(bytes.slice(offset,offset+length));
            offset += length;
            countBytes += length;
            if (countBytes === frameBytes) {
              countBytes = 0;
              lastFrameAt = Date.now();
              ready();
            }
          }
        }
        if (!closed && Date.now() - lastFrameAt > 3000) failed();
      } catch (error) { failed(); }
    }, 10);
    return { close };
  } catch (error) { close(); throw error; }
}

function launch(options) {
  const opts = options || {};
  const controlPath = opts.socketPath || socketPath;
  const secondMap = opts.secondMap || (process.platform === 'linux' &&
    require('./g38SecondMap.cjs').openSecondMap(runtimeDir));
  const controller = createController({ secondMap,
    renderer: opts.renderer || createRenderer(),
    capture: shareCapture(opts.capture || openCapture),
    settingsFile: opts.settingsFile || '/var/opt/g38-hud-settings/settings.json'
  });
  // The private runtime directory is created by systemd. The socket is
  // reachable only by applications in the common MGU application group.
  if (fs.existsSync(controlPath)) {
    if (!fs.lstatSync(controlPath).isSocket()) throw Error('Unexpected control socket path');
    fs.unlinkSync(controlPath);
  }
  const server = net.createServer(socket => {
    let bytes = '';
    socket.setEncoding('utf8');
    socket.setTimeout(1500, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', chunk => {
      bytes += chunk;
      if (bytes.length > 4096) return socket.destroy();
      const newline = bytes.indexOf('\n');
      if (newline < 0) return;
      socket.removeAllListeners('data');
      try { socket.end(JSON.stringify(controller.request(JSON.parse(bytes.slice(0, newline)))) + '\n'); }
      catch (error) { socket.end(JSON.stringify({error: error.message}) + '\n'); }
    });
  });
  server.maxConnections = 8;
  server.listen(controlPath, () => {
    if (process.platform !== 'win32') fs.chmodSync(controlPath, 0o660);
  });
  return {
    server,
    close() { controller.close(); if(secondMap) secondMap.close(); server.close(); }
  };
}

if (require.main === module) {
  const service = launch();
  process.once('SIGTERM', () => service.close());
}
module.exports = { createController, launch };
