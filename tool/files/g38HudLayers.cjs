'use strict';

const { DEFAULT_PLACEMENT, layoutBounds } = require('./g38HudSettings.cjs');

// Coordinates on a reference 800 x 480 render target. Keep the lower left
// clear of our layers until the original speed display is measured in-car.
const regions = Object.freeze({
  road: Object.freeze({ x: 42, y: 33, w: 278, h: 78, textHeight: 48 }),
  maneuver: Object.freeze({ x: 334, y: 33, w: 170, h: 78, textHeight: 56 }),
  largeArrow: Object.freeze({ x: 421, y: 64, w: 147, h: 198 }),
  largeDistance: Object.freeze({ x: 580, y: 165, w: 148, h: 66, textHeight: 60 }),
  lane: Object.freeze({ x: 80, y: 117, w: 228, h: 64 }),
  junction: Object.freeze({ x: 536, y: 33, w: 216, h: 249 }),
  service: Object.freeze({ x: 343, y: 372, w: 258, h: 55 }),
  trip: Object.freeze({ x: 618, y: 277, w: 128, h: 150 }),
  replayLabel: Object.freeze({ x: 46, y: 211, w: 112, h: 38, textHeight: 25 })
});
const calibrationRegion = 'calibration';
const calibrationMs = 30000;

const MAX_AGE_MS = 3500;

function createHudLayers(renderer, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Invalid HUD dimensions');
  }
  const scale = Math.min(width / 800, height / 480);
  const left = (width - 800 * scale) / 2;
  const top = (height - 480 * scale) / 2;
  const layers = Object.create(null);
  let placement = DEFAULT_PLACEMENT;
  let sizes = {};

  function transform() {
    const position = placement;
    const zoomX = position.width / 100;
    const zoomY = position.height / 100;
    return {
      x: 400 - (layoutBounds.x + layoutBounds.w / 2) * zoomX + position.x,
      y: 240 - (layoutBounds.y + layoutBounds.h / 2) * zoomY + position.y,
      zoomX,
      zoomY
    };
  }

  function clear(name) {
    const current = layers[name];
    if (!current) return;
    delete layers[name];
    clearTimeout(current.timer);
    renderer.drop(current.ref);
  }

  function show(name, image) {
    const calibration = name === calibrationRegion;
    const activeRegions = regions;
    if (!calibration && !Object.prototype.hasOwnProperty.call(activeRegions, name)) return false;
    const now = Date.now();
    if (!image || !Number.isFinite(image.expiresAt) || image.expiresAt <= now ||
        !Number.isInteger(image.width) || !Number.isInteger(image.height) ||
        image.width < 1 || image.height < 1 || image.width > 800 || image.height > 480 ||
        !(image.rgba instanceof Uint8Array || image.rgba instanceof Uint8ClampedArray) ||
        image.rgba.length !== image.width * image.height * 4) {
      clear(name);
      return false;
    }
    let slot = calibration ? layoutBounds : activeRegions[name];
    if (name === 'lane' && image.formattedLane) {
      slot = {x:42,y:93,w:300,h:72};
    }
    const { x: offsetX, y: offsetY, zoomX, zoomY } = transform();
    const scaleX = scale * zoomX;
    const scaleY = scale * zoomY;
    const textHeight = image.text === true && slot.textHeight;
    const fit = Math.min(slot.w / image.width, slot.h / image.height);
    const size = sizes[name];
    const imageScale = size ? Math.min(slot.w*scaleX/image.width, slot.h*scaleY/image.height) * size/100 : 0;
    // Keep glyph proportions even when the two calibration axes differ.
    const textScale = textHeight ? Math.min(
      fit * scaleX, textHeight * Math.min(scaleX,scaleY) / image.height
    ) * (size || 100) / 100 : 0;
    const w = calibration ? Math.ceil(slot.w * scaleX) :
      Math.floor(image.width * (textHeight ? textScale : imageScale || fit * scaleX));
    const h = calibration ? Math.ceil(slot.h * scaleY) :
      Math.floor(image.height * (textHeight ? textScale : imageScale || fit * scaleY));
    if (w < 1 || h < 1) {
      clear(name);
      return false;
    }
    let x = Math.round(left + offsetX * scale + slot.x * scaleX +
      (['lane','largeArrow','largeDistance'].includes(name) ? (slot.w * scaleX - w) / 2 :
        (name === 'junction' || name === 'service' ? slot.w * scaleX - w : 0)));
    let y = Math.round(top + offsetY * scale + slot.y * scaleY +
      (calibration ? 0 : (slot.h * scaleY - h) / 2));
    if (size) {
      x=Math.max(0,Math.min(width-w,x));
      y=Math.max(0,Math.min(height-h,y));
    }
    let current = layers[name];
    if (current && (current.iw !== image.width || current.ih !== image.height ||
        current.x !== x || current.y !== y || current.w !== w || current.h !== h)) {
      clear(name);
      current = null;
    }
    if (!current) {
      const ref = renderer.image({ target: 'hud', x, y, w, h, iw: image.width, ih: image.height, sampling: 'bilinear' });
      current = layers[name] = { ref, iw: image.width, ih: image.height, x, y, w, h, timer: null };
    }
    clearTimeout(current.timer);
    current.timer = setTimeout(() => clear(name),
      Math.min(calibration ? calibrationMs : MAX_AGE_MS, image.expiresAt - now));
    if (image.reusePixels && current.rgba === image.rgba) return true;
    try {
      const pixels = Buffer.isBuffer(image.rgba) ? image.rgba : Buffer.from(image.rgba);
      if (renderer.pixels(current.ref, null, pixels) === false) {
        clear(name);
        return false;
      }
      current.rgba = image.reusePixels ? image.rgba : null;
    } catch (err) {
      clear(name);
      throw err;
    }
    return true;
  }

  return {
    show,
    clear,
    setPlacement(value) { placement = value; },
    setSizes(value) { sizes = value; },
    showCalibration() {
      const bounds = layoutBounds;
      const width = bounds.w / 4;
      const height = bounds.h / 4;
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const dx = Math.abs(x - Math.floor(width / 2));
          const dy = Math.abs(y - Math.floor(height / 2));
          if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2 ||
              (dx <= 1 && dy <= 6) || (dy <= 1 && dx <= 6)) {
            rgba.fill(255, (y * width + x) * 4, (y * width + x + 1) * 4);
          }
        }
      }
      return show(calibrationRegion, { width, height, rgba, expiresAt: Date.now() + calibrationMs });
    },
    clearAll: () => Object.keys(layers).forEach(clear)
  };
}

module.exports = { regions, createHudLayers, calibrationMs };
