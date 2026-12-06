'use strict';

const fs = require('fs');
const path = require('path');

const manager = 'de.bmw.infotainment.a4a.carplay.CarPlayManager';
const drivingExperience = 'de.bmw.infotainment.drivingexcitement.FES';
const drivingModeField = 'statusFESVehicleDynamicSwitchHMI';
const projected = 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding';
const eventList = 'de.bmw.infotainment.navigation.guiding.GuidanceEventList';
const guidance = 'de.bmw.infotainment.navigation.guiding.Guidance';
const directions = ['NONE', 'STRAIGHT_ON', 'LEFT', 'SLIGHT_LEFT', 'HARD_LEFT', 'RIGHT',
  'SLIGHT_RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT', 'UTURN_LEFT'];
const directionKeys = { STRAIGHT_ON:'straight', LEFT:'left', SLIGHT_LEFT:'slight_left', HARD_LEFT:'hard_left',
  RIGHT:'right', SLIGHT_RIGHT:'slight_right', HARD_RIGHT:'hard_right', UTURN_LEFT:'uturn_left', UTURN_RIGHT:'uturn_right' };
const units = ['NONE', 'KM', 'MILE_UK', 'MILE_US', 'METER', 'YARD', 'FEET'];
const unitText = { KM:'km', METER:'m', MILE_UK:'mi', MILE_US:'mi', YARD:'yd', FEET:'ft' };
const branches = [null, 'BRANCH_LEFT', 'BRANCH_RIGHT', 'HIGHWAY_IN_LEFT', 'HIGHWAY_IN_RIGHT',
  'HIGHWAY_IN_STRAIGHT', 'HIGHWAY_OUT_LEFT', 'HIGHWAY_OUT_RIGHT', 'HIGHWAY_OUT_STRAIGHT',
  'FORK_LEFT', 'FORK_RIGHT', 'TRIPLE_FORK_LEFT', 'TRIPLE_FORK_RIGHT', 'TRIPLE_FORK_STRAIGHT'];
const take = (value, names) => {
  const v = value && typeof value === 'object' ? value.name || value.value : value;
  return typeof v === 'number' ? names[v] : v;
};
const clean = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0,n) : '';

function distance(data) {
  const f = data && data.formattedDistance;
  const unit = f && unitText[take(f.unit,units)];
  const value = f && (typeof f.distance === 'number' ? String(f.distance) : clean(f.distance,24));
  const rawValue = f && f.rawDistance !== undefined ? f.rawDistance : data && data.rawDistance;
  const raw = Number.isInteger(rawValue) && rawValue >= 0 && rawValue < 20000000 ? rawValue : null;
  if (unit && /^\d[\d ,.]*$/.test(value)) {
    const numeric = Number(/^\d{1,3}([, ]\d{3})+$/.test(value) ? value.replace(/[, ]/g,'') : value.replace(',','.'));
    const factor = {km:1000,m:1,mi:1609.344,yd:0.9144,ft:0.3048}[unit];
    const shown = numeric * factor;
    const precision = factor / Math.pow(10,(value.split(/[.,]/)[1] || '').length);
    const precise = raw !== null && Math.abs(shown-raw) <= Math.max(2,precision) &&
      (raw > 0 || shown === 0) ? raw : precision <= 10 ? shown : null;
    return { text:value, unit, metres:Number.isFinite(shown) ? shown : raw, progressMetres:precise };
  }
  return raw === null ? null : {
    text:raw < 1000 ? String(raw) : (raw / 1000).toFixed(1), unit:raw < 1000 ? 'm' : 'km', metres:raw, progressMetres:raw
  };
}

function eventsFrom(reply) {
  if (!reply || ![undefined,0,'NO_ERROR'].includes(reply.GuidanceEventListError)) return [];
  const view = reply.viewContent && reply.viewContent[0];
  const list = view && view.eventsInView;
  return Array.isArray(list) ? list.filter(Boolean).map(item => item.maneuver || item) : [];
}

// Record schema evidence from the existing read without collecting route text.
function inspectLaneReply(reply) {
  if (reply == null) return {state:'unavailable',fields:[]};
  if (![undefined,0,'NO_ERROR'].includes(reply.GuidanceEventListError)) {
    return {state:'rejected',fields:[]};
  }
  const fields = new Set();
  let visited = 0;
  const laneField = /^(laneGuid(?:ance|ing)s?|currentLaneGuidance|linkedLaneGuidance|lanes|laneInfos?|availableLanes|recommendedLanes|laneDirections)$/i;
  function visit(value, depth) {
    if (!value || typeof value !== 'object' || depth > 9 || visited++ >= 256 || fields.size >= 6) return;
    if (Array.isArray(value)) {
      value.slice(0,12).forEach(item => visit(item,depth+1));
      return;
    }
    for (const field of Object.keys(value).slice(0,48)) {
      const child = value[field];
      if (laneField.test(field) && child && typeof child === 'object' && Object.keys(child).length) {
        fields.add(field + (Array.isArray(child) ? '['+child.length+']' : ''));
      }
      visit(child,depth+1);
    }
  }
  visit(reply,0);
  return {state:fields.size ? 'candidate' : eventsFrom(reply).length ? 'events-only' : 'empty',
    fields:Array.from(fields)};
}

function decodeProjectedLanes(value) {
  const row = value && Array.isArray(value.rows) && value.rows[0];
  if (!row || !Array.isArray(row.lanes) || !row.lanes.length || row.lanes.length>16) return null;
  const direction = raw => {
    const key=take(raw,directions);
    return Object.prototype.hasOwnProperty.call(directionKeys,key) ? directionKeys[key] : null;
  };
  const list = raw => Array.isArray(raw) ? raw.slice(0,10).map(direction).filter(Boolean) : [];
  const lanes = [];
  for (let i=0;i<row.lanes.length;i++) {
    const lane=row.lanes[i];
    if (!lane || typeof lane !== 'object') return null;
    const follow=Array.from(new Set([direction(lane.directionToFollow)].concat(list(lane.directionsToFollow)).filter(Boolean)));
    const other=Array.from(new Set(list(lane.otherDirections))).filter(key=>!follow.includes(key));
    if (!follow.length && !other.length) return null;
    lanes.push({follow,other,highlight:lane.isHighlighted===true || row.recommendedCarPositionLaneIndex===i});
  }
  return lanes;
}

function decodeTurn(reply) {
  for (const e of eventsFrom(reply)) {
    for (const kind of ['intersection','branch','roundabout','alongMainRoad','laneChange','destinationManeuver']) {
      const v = e[kind];
      if (!v || v.unreliable === true) continue;
      const elements = v.description && v.description.elements;
      const road = Array.isArray(elements) ? clean(elements.slice(0,8).map(el => clean(el && el.text,48)).join(' '),64) : '';
      let direction = '';
      if (kind === 'intersection') direction = directionKeys[take(v.direction,directions)] || '';
      if (kind === 'roundabout') direction = 'roundabout';
      if (kind === 'destinationManeuver') direction = 'destination';
      if (kind === 'branch' || kind === 'alongMainRoad' || kind === 'laneChange') {
        const side = kind === 'branch' ? take(v.branchType,branches) :
          take(kind === 'alongMainRoad' ? v.mainRoadDirection : v.changeSide,
            kind === 'alongMainRoad' ? ['LEFT','RIGHT'] : [null,'LEFT','RIGHT']);
        if (typeof side === 'string') direction = side.endsWith('LEFT') ? 'slight_left' :
          side.endsWith('RIGHT') ? 'slight_right' : side.endsWith('STRAIGHT') ? 'straight' : '';
      }
      const distanceToTurn = distance(v);
      const exitNumber = kind === 'roundabout' && Number.isInteger(v.exitNumber) &&
        v.exitNumber > 0 && v.exitNumber < 255 ? v.exitNumber : undefined;
      if (road || direction || distanceToTurn) return {
        instruction:road, direction, distance:distanceToTurn, exitNumber,
        key:Number.isInteger(v.uid) ? String(v.uid) : null,
        needsJunction:kind === 'branch' || kind === 'roundabout' ||
          (kind === 'intersection' && Boolean(direction && direction !== 'straight'))
      };
    }
  }
  return null;
}

function decodeTrip(value) {
  if (!value || typeof value !== 'object') return {};
  const eta = value.estimatedArrivalTime;
  const clock = eta && (eta.time || eta);
  const hour = clock && (clock.hour === undefined ? clock.hours : clock.hour);
  const minute = clock && (clock.minute === undefined ? clock.minutes : clock.minute);
  const pad = n => ('0' + n).slice(-2);
  const dateValid = !eta || !eta.date || (eta.date.invalid !== true &&
    (eta.date.year === undefined || eta.date.year >= 1970));
  const when = dateValid && (!clock || clock.invalid !== true) && Number.isInteger(hour) && hour >= 0 && hour <= 23 &&
    Number.isInteger(minute) && minute >= 0 && minute <= 59 ? pad(hour) + ':' + pad(minute) : '';
  const seconds = value.travelTime;
  const remaining = distance(value);
  const minutes = Number.isInteger(seconds) && seconds >= 0 && seconds <= 86400 &&
    (seconds > 0 || (remaining && remaining.metres === 0)) ? Math.ceil(seconds / 60) : null;
  const duration = minutes === null ? '' : minutes >= 60 ?
    Math.floor(minutes / 60) + '小时' + (minutes % 60) + '分' : minutes + '分钟';
  return { remaining, duration, eta:when };
}

function lastWaypoint(value) {
  if (!Array.isArray(value) || !value.length) return null;
  return value.slice().reverse().find(waypoint => waypoint && waypoint.isCheckeredFlag === true) ||
    value[value.length - 1];
}

function eventQuery() {
  return { viewConfigs: [{
    viewport: { startPoint: { anchorPoint: { standardReferencePoint:'CCP' }, offsets:[] },
      maxElementCount:6,endPoints:[],includedTypes:['INCLUDE_ACTIVE_MANEUVERS','INCLUDE_LANE_GUIDINGS',
        'INCLUDE_ALONG_MAIN_ROAD','INCLUDE_DESTINATIONS'] },
    options:[],minimumUpdateIntervalMs:1000,segmentItemRasterLength:100
  }] };
}

function nativeTick(fn) {
  return new Promise((resolve,reject) => setImmediate(() => {
    Promise.resolve().then(fn).then(resolve,reject);
  }));
}

function createSource(open, report) {
  const proxies = new Map();
  const observed = new Map();
  let activeReads = 0;
  const stage = report || (() => {});
  async function proxyFor(iface, instance) {
    const key = iface + ':' + instance;
    if (!proxies.has(key)) proxies.set(key,await open(iface,instance));
    return proxies.get(key);
  }
  async function read(iface, instance, field, params) {
    const proxy = await proxyFor(iface,instance);
    if (proxy.isAvailable && !proxy.isAvailable()) throw Error('服务未就绪');
    return nativeTick(() => params ? proxy.callMethod(field,params,850) : proxy.getValue(field,850));
  }
  const optional = (...args) => read(...args).catch(() => null);

  async function watch(iface,instance,field) {
    const proxy = await proxyFor(iface,instance);
    if (!observed.has(field)) {
      const record = { value:undefined, at:0 };
      if (typeof proxy.subscribeToAvailability === 'function') {
        try {
          await nativeTick(() => proxy.subscribeToAvailability(available => {
            if (!available) {
              record.value = undefined;
              record.at = 0;
            }
          }));
        } catch (error) {
          stage(field + ' 可用状态订阅失败');
        }
      }
      if (typeof proxy.subscribe === 'function') {
        try {
          await nativeTick(() => proxy.subscribe({name:field,onReceive:value => {
            record.value = value;
            record.at = Date.now();
          }}));
        } catch (error) {
          stage(field + ' 订阅失败');
        }
      }
      observed.set(field,record);
    }
    const record = observed.get(field);
    if (proxy.isAvailable && !proxy.isAvailable()) return { value:undefined, at:0 };
    return record;
  }

  async function projectedLanes() {
    const field='currentLaneGuiding';
    try {
      const record=await watch(projected,'Main_Instance',field);
      if (record.value !== undefined && Date.now()-record.at<3000) {
        return decodeProjectedLanes(record.value);
      }
      return decodeProjectedLanes(await optional(projected,'Main_Instance',field));
    } catch (error) {
      stage('CarPlay 车道读取失败：'+error.message);
      return null;
    }
  }

  async function activeState() {
    const record = await watch(manager,'CarPlayManagerInst1','projectedGuidanceActive');
    if (typeof record.value === 'boolean') return record.value;
    const value = await read(manager,'CarPlayManagerInst1','projectedGuidanceActive');
    if (typeof value !== 'boolean') throw Error('状态字段无有效值');
    return value;
  }

  function inactive() {
    activeReads = 0;
    const lane = observed.get('currentLaneGuiding');
    if (lane) {
      lane.value = undefined;
      lane.at = 0;
    }
    return {active:false,reason:'inactive'};
  }

  return {
    async readSportMode() {
      const record = await watch(drivingExperience, '1', drivingModeField);
      const status = record.value === undefined ? await read(drivingExperience, '1', drivingModeField) : record.value;
      const mode = status && status.actualValueModeDrivingExperience;
      if (typeof mode === 'number' || (typeof mode === 'string' && /^\d+$/.test(mode))) {
        const value = Number(mode);
        if ([1, 2, 3, 15, 16, 23, 28].includes(value)) return true;
        return [4, 5, 6, 7, 8, 9, 10, 17, 18, 19, 20, 21].includes(value) ? false : null;
      }
      if (typeof mode !== 'string') return null;
      if (/SPORT|BOOST/i.test(mode)) return true;
      return /COMFORT|ECO|ADAPTIV|HYBRID|ELECTRIC|ELEKTR/i.test(mode) ? false : null;
    },
    reset() { activeReads = 0; },
    async read() {
      let active, stateError;
      try {
        active = await activeState();
      } catch (error) {
        stateError = error.message;
        stage('CarPlay 状态读取失败：' + stateError);
      }
      if (active === false) {
        stage('CarPlay 路线未激活');
        return inactive();
      }

      let waypoints;
      try {
        const record = await watch(projected,'Main_Instance','waypoints');
        if (Date.now() - record.at < 8000) waypoints = record.value;
      } catch (error) {
        stage('CarPlay 航点读取失败：' + error.message);
      }

      // A fresh phone waypoint notification is independent of CarPlayManager.
      // Do not treat a cached value from a getter as proof that a route is live.
      const notified = decodeTrip(lastWaypoint(waypoints));
      const waypointActive = Boolean(notified.duration || (notified.remaining && notified.remaining.metres > 0));
      if (active !== true && !waypointActive) {
        activeReads = 0;
        return {active:false,reason:'state-unavailable',detail:stateError};
      }
      if (activeReads < 2) activeReads++;
      if (activeReads < 2) return {active:false,reason:'stabilizing'};

      const laneRead = projectedLanes();
      stage('读取路线事件');
      const events = await optional(eventList,'Main_Instance','queryContent',eventQuery());
      if (active === true && waypoints === undefined) {
        waypoints = await optional(projected,'Main_Instance','waypoints');
      }
      const summary = decodeTrip(lastWaypoint(waypoints));
      if (!(summary.duration && summary.eta && summary.remaining) && active === true) {
        const provider = await optional(guidance,'Main_Instance','guidingProvider');
        if (take(provider,[null,'CAR_PLAY']) === 'CAR_PLAY') {
          const trip = await optional(guidance,'Main_Instance','finalDestinationInfo');
          const fallback = decodeTrip(trip);
          for (const field of ['remaining','duration','eta']) {
            if (!summary[field] && fallback[field]) summary[field] = fallback[field];
          }
        }
      }
      const lanes = await laneRead;
      const managerSignal = observed.get('projectedGuidanceActive');
      if (managerSignal && managerSignal.value === false) return inactive();
      const arrival = eventsFrom(events).map(e => e.destinationManeuver)
        .find(value => value && value.isCheckeredFlag === true && value.unreliable !== true);
      if (!summary.remaining && arrival) summary.remaining = distance(arrival);
      return {active:true,turn:decodeTurn(events),trip:summary,lanes,
        laneProbe:inspectLaneReply(events),
        events:events === null ? 'unavailable' : eventsFrom(events).length ? 'present' : 'empty'};
    }
  };
}

async function nativeProxy(iface, instance) {
  const nativeName = 'someip';
  let someip;
  try {
    someip = require(nativeName);
  } catch (error) {
    throw Error('SOME/IP 运行组件无法加载');
  }
  // The linked bundle runs in oap_<uid>/source/javascript, while MainApp
  // generates the app's ACL and definitions alongside source/ in its home.
  const definitions = path.resolve(__dirname,'..','..','someipInterfaces');
  const filename = path.join(definitions,iface.replace(/\./g,'_') + '.json');
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(filename,'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw Error('无法读取车机接口配置');
    if (!fs.existsSync(definitions)) throw Error('车机未生成应用接口目录');
    throw Error('车机缺少 ' + iface.split('.').pop() + ' 接口配置');
  }
  try {
    const proxy = await nativeTick(() => someip.buildProxy(cfg,instance));
    await nativeTick(() => proxy.init());
    return proxy;
  } catch (error) {
    throw Error('车机接口初始化失败');
  }
}

module.exports = { createSource, nativeProxy, decodeTurn, decodeTrip, inspectLaneReply, decodeProjectedLanes };
