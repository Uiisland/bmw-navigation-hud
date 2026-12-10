'use strict';

const {elapsedMs} = require('./g38HudPerformance.cjs');

// The renderer expects luma followed by rows containing U and V side by side.
function makeAtlas(rgb, w, h, atlas) {
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      let red = 0, green = 0, blue = 0;
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          const i = (y + row) * w + x + col;
          const r = rgb[3*i], g = rgb[3*i+1], b = rgb[3*i+2];
          atlas[i] = 16 + ((66*r + 129*g + 25*b + 128) >> 8);
          red += r; green += g; blue += b;
        }
      }
      const at = w*h + (y/2)*w + x/2;
      atlas[at] = 128 + ((-38*red - 74*green + 112*blue + 512) >> 10);
      atlas[at+w/2] = 128 + ((112*red - 94*green - 18*blue + 512) >> 10);
    }
  }
}

function paint(rgb, width, height, region) {
  const {x,y,w,h,iw,ih} = region.box;
  const src = region.bytes;
  if (!src) return;
  for (let dy = Math.max(0,-y); dy < Math.min(h,height-y); dy++) {
    const sy = Math.min(ih-1,Math.max(0,(dy+0.5)*ih/h-0.5));
    const top = Math.floor(sy), bottom = Math.min(top+1,ih-1), fy = sy-top;
    for (let dx = Math.max(0,-x); dx < Math.min(w,width-x); dx++) {
      const sx = Math.min(iw-1,Math.max(0,(dx+0.5)*iw/w-0.5));
      const left = Math.floor(sx), right = Math.min(left+1,iw-1), fx = sx-left;
      const a = 4*(top*iw+left), b = 4*(top*iw+right);
      const c = 4*(bottom*iw+left), d = 4*(bottom*iw+right);
      const wa = (1-fx)*(1-fy)*src[a+3]/255, wb = fx*(1-fy)*src[b+3]/255;
      const wc = (1-fx)*fy*src[c+3]/255, wd = fx*fy*src[d+3]/255;
      const background = 1-wa-wb-wc-wd;
      const out = ((y+dy)*width+x+dx)*3;
      for (let k=0;k<3;k++)
        rgb[out+k] = Math.round(background*rgb[out+k]+wa*src[a+k]+wb*src[b+k]+wc*src[c+k]+wd*src[d+k]);
    }
  }
}

function createHudVideo(renderer, width, height, onError) {
  const regions = new Set();
  let timer, ref, rgb, atlas, dirty = true, sentAt = 0;
  let sequence = 0;
  let measuredFrame;
  function release() {
    clearInterval(timer);
    timer = null;
    if (ref != null) renderer.drop(ref);
    ref = rgb = atlas = null;
    sentAt = 0;
    measuredFrame = null;
  }
  function flush() {
    if (!regions.size) return release();
    if (!dirty && Date.now()-sentAt < 1500) return;
    const measure = dirty && measuredFrame;
    const composeStart = measure && process.hrtime();
    if (!atlas) {
      rgb = Buffer.alloc(width*height*3);
      atlas = Buffer.alloc(width*height*3/2);
    }
    if (dirty) {
      rgb.fill(0);
      for (const region of regions) paint(rgb,width,height,region);
      makeAtlas(rgb,width,height,atlas);
      dirty = false;
    }
    const composeMs = measure && elapsedMs(composeStart);
    const submitStart = measure && process.hrtime();
    let accepted = false;
    measuredFrame = null;
    try {
      if (ref == null) ref = renderer.video({target:'hud',klass:'content',contend:1,yield:1,
      x:0,y:0,w:width,h:height,vw:width,vh:height,fps:8});
      if (!ref) throw Error('渲染器拒绝创建 HUD 视频层');
      accepted = renderer.frame(ref,atlas,++sequence);
      if (accepted) sentAt = Date.now();
    } finally {
      if (measure) measure.done(composeMs,elapsedMs(submitStart),accepted);
    }
  }
  return {
    image(box) {
      const region = {box};
      regions.add(region);
      if (!timer) timer = setInterval(() => {
        try { flush(); } catch (error) { onError(error); }
      },125);
      return region;
    },
    pixels(region,area,bytes) { region.bytes = bytes; dirty = true; return true; },
    measureJunction(bytes, done) {
      const region = Array.from(regions).find(region => region.bytes === bytes);
      if (region) measuredFrame = {done,region};
    },
    drop(region) {
      regions.delete(region);
      if (measuredFrame && measuredFrame.region === region) measuredFrame = null;
      dirty = true;
    },
    close() { regions.clear(); release(); dirty = true; }
  };
}
module.exports = {createHudVideo, makeAtlas};
