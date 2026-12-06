'use strict';

const { FrameReader, cropBgra } = require('./frameAdapter.cjs');

function createCenterPipeline(options) {
  const { width, height, viewport, roi, state, hud, laneMatcher, laneMatte, serviceDetector } = options;
  const visuals = ['lane', 'junction', 'service'];
  let laneCandidate = null;
  let serviceStreak = 0;

  function clear() {
    laneCandidate = null;
    serviceStreak = 0;
    visuals.forEach(name => hud.clear(name));
  }

  function crop(frame, name) {
    return roi[name] ? cropBgra(frame, width, height, viewport, roi[name]) : null;
  }

  function show(name, image, expiresAt) {
    if (image) hud.show(name, Object.assign({}, image, { expiresAt }));
    else hud.clear(name);
  }

  function onFrame(frame) {
    try {
      const current = state();
      if (!current || current.amapMainVisible !== true || current.navigationActive !== true) {
        clear();
        return;
      }
      const expiresAt = Date.now() + 1500;
      const lanes = ['laneUpper', 'laneLower'].map(name => crop(frame, name));
      const matches = lanes.map(image => image &&
        laneMatcher.detectLaneStructure(image.rgba, image.width, image.height).show === true);
      // A single unambiguous match must repeat before it is shown.
      const candidate = matches[0] && !matches[1] ? 0 : matches[1] && !matches[0] ? 1 : null;
      const lane = candidate !== null && candidate === laneCandidate ? lanes[candidate] : null;
      laneCandidate = candidate;
      const matte = lane && laneMatte.prepare(lane.rgba, lane.width, lane.height);
      show('lane', matte && matte.ok ? matte : null, expiresAt);

      const service = crop(frame, 'service');
      serviceStreak = service &&
        serviceDetector.detect(service.rgba, service.width, service.height).ok === true
        ? Math.min(serviceStreak + 1, 2) : 0;
      show('service', serviceStreak === 2 ? service : null, expiresAt);
      show('junction', current.showJunction === true ? crop(frame, 'junction') : null, expiresAt);
    } catch (error) {
      clear();
      throw error;
    }
  }

  const reader = new FrameReader(width, height, onFrame);
  return {
    push: chunk => reader.push(chunk),
    reset() {
      reader.reset();
      clear();
    }
  };
}

module.exports = { createCenterPipeline };
