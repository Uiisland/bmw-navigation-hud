'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const glyphWidth = 32;
const glyphHeight = 40;
const recordSize = 3 + glyphWidth * glyphHeight;
const fontPath = path.join(__dirname,'noto-sc-g38.bin');
const glyphCache = new Map();
const pageCache = new Map();
const textCache = new Map();
let pageIndex = null;

function remember(cache, key, value, capacity) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > capacity) cache.delete(cache.keys().next().value);
  return value;
}

function readAt(fd, length, position) {
  const bytes = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const count = fs.readSync(fd, bytes, read, length - read, position + read);
    if (!count) throw Error('HUD 字库文件不完整');
    read += count;
  }
  return bytes;
}

function loadPage(page) {
  if (pageCache.has(page)) return remember(pageCache,page,pageCache.get(page),2);
  const fd = fs.openSync(fontPath,'r');
  try {
    if (!pageIndex) {
      const header = readAt(fd,4 + 256 * 8,0);
      if (header.toString('ascii',0,4) !== 'G38G') throw Error('HUD 字库格式不匹配');
      pageIndex = header;
    }
    const entry = 4 + page * 8;
    const offset = pageIndex.readUInt32LE(entry);
    const size = pageIndex.readUInt32LE(entry + 4);
    if (!size) return null;
    if (offset < pageIndex.length || size > recordSize * 256) throw Error('HUD 字库索引无效');
    const bytes = zlib.inflateSync(readAt(fd,size,offset));
    if (bytes.length % recordSize || bytes.length > recordSize * 256) throw Error('HUD 字形页长度无效');
    return remember(pageCache,page,bytes,2);
  } finally {
    fs.closeSync(fd);
  }
}

function loadGlyph(code) {
  if (glyphCache.has(code)) return remember(glyphCache,code,glyphCache.get(code),512);
  const page = code <= 0xffff ? loadPage(code >>> 8) : null;
  if (page) {
    for (let i = 0; i < page.length; i += recordSize) {
      if (page.readUInt16LE(i) !== code) continue;
      const ink = Buffer.from(page.slice(i + 3,i + recordSize));
      return remember(glyphCache,code,{advance:page[i + 2],ink},512);
    }
  }
  if (code === 0x25a1) throw Error('HUD 字库缺少占位字形');
  return remember(glyphCache,code,loadGlyph(0x25a1),512);
}

const maneuverIcons = require('./maneuver-icons.json');
const tripIcons = require('./trip-icons.json');

function line(text, limit, icon, bold) {
  const cells = [];
  let width = 0;
  if (Array.isArray(icon)) {
    cells.push({x:0,glyph:{advance:40,stride:40,ink:icon}});
    width = text ? 46 : 40;
  }
  for (const c of text) {
    const glyph = loadGlyph(c.codePointAt(0));
    if (width + glyph.advance > limit) break;
    cells.push({x:width,glyph});
    width += glyph.advance;
  }
  if (!width) return null;
  const rgba = Buffer.alloc(width*glyphHeight*4);
  for (const cell of cells) {
    for (let y = 0; y < glyphHeight; y++) {
      for (let x=0;x<cell.glyph.advance;x++) {
        const alpha = cell.glyph.ink[y*(cell.glyph.stride || glyphWidth)+x];
        const i = (y*width+cell.x+x)*4;
        rgba[i] = rgba[i+1] = rgba[i+2] = 255;
        rgba[i+3] = bold && x > 0 ? Math.max(alpha,cell.glyph.ink[y*(cell.glyph.stride || glyphWidth)+x-1]) : alpha;
      }
    }
  }
  return {width,height:glyphHeight,rgba,text:true,reusePixels:true};
}

function one(name,text,limit,direction) {
  if (!text && !maneuverIcons[direction]) {
    textCache.delete(name);
    return null;
  }
  let cached = textCache.get(name);
  if (!cached || cached.text !== text || cached.direction !== direction) {
    cached = {text,direction,image:line(text,limit,maneuverIcons[direction],name==='maneuver' || name==='compactRoad')};
    textCache.set(name,cached);
  }
  return cached.image && Object.assign({},cached.image,{expiresAt:Date.now()+3500});
}
const measure = value => value ? [value.text, value.unit].filter(Boolean).join(' ') : '';

function tripImage(value) {
  const values = [value.eta && value.eta + ' 到', measure(value.remaining), value.duration];
  const key = JSON.stringify(values);
  let cached = textCache.get('trip');
  if (!cached || cached.key !== key) {
    const groups = ['arrival','remaining','duration']
      .map((kind, index) => values[index] && line(values[index], 248, tripIcons[kind])).filter(Boolean);
    if (!groups.length) {
      textCache.delete('trip');
      return null;
    }
    const gap = 4;
    const height = groups.length * (glyphHeight + gap) - gap;
    const width = Math.max(...groups.map(group => group.width));
    const rgba = Buffer.alloc(width * height * 4);
    let top = 0;
    for (const group of groups) {
      for (let y = 0; y < glyphHeight; y++) {
        group.rgba.copy(rgba, ((top + y) * width) * 4, y * group.width * 4, (y + 1) * group.width * 4);
      }
      top += glyphHeight + gap;
    }
    cached = { key, image:{width,height,rgba,text:true,reusePixels:true} };
    textCache.set('trip',cached);
  }
  return Object.assign({},cached.image,{expiresAt:Date.now()+3500});
}

function render(hud, value, settings, replay, mapVisible) {
  const action = measure(value.distance);
  const exit = value.direction === 'roundabout' && Number.isInteger(value.exitNumber) &&
    value.exitNumber > 0 && value.exitNumber < 255 ? '第' + value.exitNumber + '出口驶出' : '';
  const instruction = [exit, value.instruction].filter(Boolean).join('　');
  const images = { road:one(mapVisible ? 'compactRoad' : 'road',instruction,480), maneuver:mapVisible ? one('maneuver',action,288,value.direction) : null,
    largeArrow:mapVisible ? null : one('largeArrow','',40,value.direction),
    largeDistance:mapVisible ? null : one('largeDistance',action,288),
    trip:settings.show.eta && !mapVisible ? tripImage(value) : null, replayLabel:one('replayLabel',replay ? '回放' : '',100) };
  for (const name of Object.keys(images)) {
    if (images[name]) hud.show(name,images[name]);
    else hud.clear(name);
  }
}

const { drawDivider } = require('./laneDividers.cjs');
let cachedLane;
function laneImage(lanes) {
  if (!Array.isArray(lanes) || !lanes.length || lanes.length>16) return null;
  const directionsFor = list => Array.isArray(list) && list.length<=10 &&
    list.every(key=>Object.prototype.hasOwnProperty.call(maneuverIcons,key));
  if (!lanes.every(lane=>lane && directionsFor(lane.follow) && directionsFor(lane.other) &&
      lane.follow.length+lane.other.length>0 && lane.follow.length+lane.other.length<=10)) return null;
  const key=JSON.stringify(lanes);
  if (cachedLane && cachedLane.key===key) return cachedLane.image;

  const groups=lanes.map(lane=>{
    const arrows=lane.follow.concat(lane.other);
    const paired=arrows.length===2 && arrows.includes('straight') &&
      (arrows.includes('left') || arrows.includes('right'));
    return {lane,arrows,paired,width:paired ? 46 : 40+14*(arrows.length-1)};
  });
  const widths=groups.map(group=>group.width);
  const width=widths.reduce((sum,w)=>sum+w+6,-6);
  if (width>800) return null;
  const height=40, rgba=Buffer.alloc(width*height*4);
  let start=0;
  groups.forEach(({lane,arrows,paired,width:laneWidth})=>{
    // Draw alternatives first so the highlighted route survives overlaps.
    for (let arrow=arrows.length-1;arrow>=0;arrow--) {
      const direction=arrows[arrow];
      const branch=paired && direction!=='straight';
      const glyph=maneuverIcons[branch ? 'left' : direction];
      const light=arrow>=lane.follow.length ? (paired ? 145 : 85) : lane.highlight===true ? 255 : 165;
      // The turn branches below the straight arrowhead and shares its stem.
      const glyphWidth=branch ? 30 : 40;
      const glyphHeight=branch ? 26 : 40;
      const left=paired ? (branch ? 1 : 3) : 14*arrow;
      const top=height-glyphHeight;
      for (let y=0;y<glyphHeight;y++) for (let x=0;x<glyphWidth;x++) {
        const alpha=glyph[Math.floor((y+0.5)*40/glyphHeight)*40+Math.floor((x+0.5)*40/glyphWidth)];
        if (!alpha) continue;
        const column=branch && direction==='right' ? laneWidth-1-left-x : left+x;
        const offset=((top+y)*width+start+column)*4;
        rgba[offset]=rgba[offset+1]=rgba[offset+2]=light;
        rgba[offset+3]=Math.max(rgba[offset+3],alpha);
      }
    }
    if (start + laneWidth < width) drawDivider(rgba,width,height,start+laneWidth+2);
    start+=laneWidth+6;
  });
  const image={width,height,rgba,formattedLane:true,reusePixels:true};
  cachedLane={key,image};
  return image;
}

module.exports = { render, laneImage };
