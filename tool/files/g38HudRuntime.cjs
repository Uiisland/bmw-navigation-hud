'use strict';

const { FrameReader, cropBgra } = require('./frameAdapter.cjs');
const { parseSettings, DEFAULT_CROPS } = require('./g38HudSettings.cjs');
const { separateCapturedLanes } = require('./laneDividers.cjs');
const cardText = require('./g38HudText.cjs');
function createHudRuntime(options) {
  const { width, height, viewport, hud, laneMatcher, laneMatte, serviceDetector } = options;
  const now = options.now || Date.now;
  const guidanceRoi = DEFAULT_CROPS.guidance;
  let settings = parseSettings(options.settings);
  let previousLane = null;
  let previousService = null;
  function clear() {
    previousLane = null;
    previousService = null;
    const state=options.state() || {};
    if (!state.protocolLane) hud.clear('lane');
    hud.clear('service');
    if (!options.externalJunction) hud.clear('junction');
  }

  function imageAt(frame, roi) {
    return cropBgra(frame, width, height, viewport, roi);
  }

  function matchRegion(frame, region, check) {
    const roi = settings.manual[region];
    if (!roi) return null;
    const match = check(imageAt(frame, roi));
    return match ? Object.assign(match,{key:region}) : null;
  }

  function matchLane(image) {
    const result = laneMatcher.detectLaneStructure(image.rgba, image.width, image.height);
    if (!result.show) return null;
    const matte = laneMatte.prepare(image.rgba, image.width, image.height,
      result.lowContrast ? {tol:12,soft:12} : undefined);
    if (matte.ok) separateCapturedLanes(matte, result.spans);
    return matte.ok ? { image:matte, rank:result.aligned || 0 } : null;
  }

  function matchDashboardLane(image) {
    const {rgba,width,height}=image;
    if (width<16 || height<12) return null;
    // Most pixels across each row belong to the card. A per-row median
    // tolerates the card gradient and a border touching the top of the ROI.
    const contrast=new Int16Array(width*height);
    const bins=new Uint16Array(256);
    let lighter=0, darker=0, uniform=0;
    for (let y=0;y<height;y++) {
      bins.fill(0);
      for (let x=0;x<width;x++) {
        const p=y*width+x, i=4*p;
        const tone=(rgba[i]+2*rgba[i+1]+rgba[i+2])>>2;
        contrast[p]=tone;
        bins[tone]++;
      }
      let bg=0, count=bins[0];
      while (count<width/2) count+=bins[++bg];
      for (let x=0;x<width;x++) {
        const delta=(contrast[y*width+x]-=bg);
        if (Math.abs(delta)<=14) uniform++;
        if (delta>9) lighter+=Math.min(delta-9,60);
        if (delta< -9) darker+=Math.min(-delta-9,60);
      }
    }
    if (uniform<width*height*.60) return null;
    const converted=new Uint8ClampedArray(rgba.length);
    const polarity=lighter>=darker ? 1 : -1;
    for (let p=0;p<contrast.length;p++) {
      const i=p*4;
      converted[i]=converted[i+1]=converted[i+2]=(contrast[p]*polarity-5)*4;
      converted[i+3]=255;
    }
    return matchLane({rgba:converted,width,height});
  }

  function matchLowerLane(image) {
    const original=matchLane(image);
    if (original) return original;
    // An expanded intersection card can leave map pixels inside the same crop.
    const {rgba,width,height}=image;
    const stride=width*4;
    let start=0, top=0, end=0;
    for (let y=0;y<=height;y++) {
      let dark=0;
      if (y<height) for (let x=0;x<width;x++) {
        const i=y*stride+x*4;
        if (Math.max(rgba[i],rgba[i+1],rgba[i+2])<48) dark++;
      }
      if (dark>=width*.55) continue;
      if (y-start>end-top) {top=start;end=y;}
      start=y+1;
    }
    if (end-top<12) return null;
    const strip={rgba:rgba.subarray(top*stride,end*stride),width,height:end-top};
    return (end-top<height && matchLane(strip)) || matchDashboardLane(strip);
  }

  function matchService(image) {
    const result = serviceDetector.detect(image.rgba, image.width, image.height);
    if (result.hint !== 'card') return null;
    const trim = result.evidence && result.evidence.trim;
    if (trim && trim.ok && (trim.w !== image.width || trim.h !== image.height)) {
      image = {width:trim.w,height:trim.h,
        rgba:serviceDetector.crop(image.rgba,image.width,image.height,trim)};
    }
    return {image};
  }

  function show(name, image) {
    if (image) hud.show(name, Object.assign({}, image, { expiresAt: now() + 1500 }));
    else hud.clear(name);
  }

  function onFrame(frame) {
    try {
      const state = options.state() || {};
      if (state.amapMainVisible !== true) {
        clear();
        return;
      }

      if (state.navigationActive !== true) {
        clear();
        return;
      }
      // The expanded intersection card can replace the normal two-line header.
      const hasGuidance = cardText.guidance(imageAt(frame, guidanceRoi));
      const junctionRoi = state.junctionRoi || settings.secondMap;
      if (!options.externalJunction) show('junction', state.showJunction === true && junctionRoi ? imageAt(frame, junctionRoi) : null);

      if (!state.protocolLane) {
        const lane = settings.show.lane && (
          (hasGuidance && matchRegion(frame, 'laneUpper', matchLane)) ||
          matchRegion(frame, 'laneLower', matchLowerLane) ||
          matchRegion(frame, 'laneDashboard', matchDashboardLane));
        const matte = lane && lane.key === previousLane ? lane.image : null;
        previousLane = lane ? lane.key : null;
        if (matte) matte.formattedLane = true;
        show('lane', matte);
      }

      const service = settings.show.service && hasGuidance ? matchRegion(frame, 'service', matchService) : null;
      const stableService = service && service.key === previousService;
      previousService = service ? service.key : null;
      show('service', stableService ? service.image : null);
    } catch (error) {
      clear();
      throw error;
    }
  }

  const reader = new FrameReader(width, height, onFrame);
  return {
    push: data => reader.push(data),
    apply(input) {
      const next = parseSettings(input);
      clear();
      settings = next;
      hud.setPlacement(settings.placement);
      hud.setSizes(settings.hudSizes);
      return settings;
    },
    reset() {
      reader.reset();
      clear();
    }
  };
}

module.exports = { createHudRuntime };
