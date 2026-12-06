'use strict';

const REGIONS = ['laneUpper', 'laneLower', 'laneDashboard', 'service', 'eta', 'junction', 'guidance'];
const EDITABLE_REGIONS = Object.freeze(['laneUpper','laneLower','laneDashboard','service','junction','trip']);
const DEFAULT_PLACEMENT = Object.freeze({ x: 0, y: 0, width: 70, height: 70 });
const PLACEMENT_LIMITS = Object.freeze({ x: [-200, 200], y: [-140, 140], width: [40, 100], height: [35, 100] });
const layoutBounds = Object.freeze({ x: 24, y: 24, w: 736, h: 408 });

function parsePlacement(input) {
  const placement = Object.assign({}, DEFAULT_PLACEMENT, input);
  if (placement.size !== undefined) {
    if (input.width === undefined) placement.width = placement.size;
    if (input.height === undefined) placement.height = placement.size;
  }
  for (const key of Object.keys(PLACEMENT_LIMITS)) {
    const [min, max] = PLACEMENT_LIMITS[key];
    if (!Number.isInteger(placement[key]) || placement[key] < min || placement[key] > max) {
      throw new RangeError('Invalid HUD placement: ' + key);
    }
  }
  return clampPlacement(placement);
}

function clampPlacement(placement) {
  const boundX = Math.min(PLACEMENT_LIMITS.x[1], Math.floor((800 - layoutBounds.w * placement.width / 100) / 2));
  const boundY = Math.min(PLACEMENT_LIMITS.y[1], Math.floor((480 - layoutBounds.h * placement.height / 100) / 2));
  return {
    x: Math.max(-boundX, Math.min(boundX, placement.x)),
    y: Math.max(-boundY, Math.min(boundY, placement.y)),
    width: placement.width,
    height: placement.height
  };
}
const DEFAULT_CROPS = Object.freeze({
  laneUpper: {x:20,y:26,w:20,h:9},
  laneLower: {x:20,y:70,w:20,h:9},
  laneDashboard: {x:73,y:27,w:20,h:10},
  service: {x:10,y:67,w:41.5,h:13},
  guidance: {x:0,y:0,w:53,h:26}
});

function parseRoi(roi) {
  if (!roi || !['x', 'y', 'w', 'h'].every(key => Number.isFinite(roi[key])) ||
      roi.x < 0 || roi.y < 0 || roi.w < 1 || roi.h < 1 ||
      roi.x + roi.w > 100 || roi.y + roi.h > 100) {
    throw new RangeError('Invalid crop: expected x, y, w, h percentages within the viewport');
  }
  return { x: roi.x, y: roi.y, w: roi.w, h: roi.h };
}

function parseSettings(input) {
  const data = input || {};
  const manual = {};
  for (const region of REGIONS) {
    const saved = data.manual && data.manual[region];
    const legacy = data.auto && data.auto[region];
    if (saved !== undefined) manual[region] = parseRoi(saved);
    else if (legacy !== undefined) manual[region] = parseRoi(legacy);
    else if (['laneUpper','laneLower','laneDashboard','service'].includes(region)) {
      manual[region] = DEFAULT_CROPS[region];
    }
  }
  const supplied = data.show || {};
  const show = {};
  for (const key of ['lane', 'service', 'eta']) {
    if (supplied[key] !== undefined && typeof supplied[key] !== 'boolean') {
      throw new TypeError('Display switch must be boolean: ' + key);
    }
    show[key] = supplied[key] !== false;
  }
  const hudSizes = {};
  for (const key of ['lane','service','junction','trip']) {
    const size = data.hudSizes && data.hudSizes[key];
    if (size !== undefined && (!Number.isInteger(size) || size < 50 || size > 150)) {
      throw new RangeError('Invalid HUD size: ' + key);
    }
    hudSizes[key]=size === undefined ? 100 : size;
  }
  return { mode:'manual', manual, show, hudSizes, autoLaunch:data.autoLaunch !== false,
    pauseInSport:data.pauseInSport !== false,
    secondMap:parseRoi(data.secondMap || {x:31,y:4,w:38,h:90}), placement:parsePlacement(data.placement) };
}

module.exports = { parseSettings, DEFAULT_CROPS, EDITABLE_REGIONS, DEFAULT_PLACEMENT, PLACEMENT_LIMITS,
  layoutBounds };
