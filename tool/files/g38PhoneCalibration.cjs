'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { FrameReader } = require('./frameAdapter.cjs');

const width = 1920, height = 720;
const full = {x:0,y:0,w:100,h:100};
const { EDITABLE_REGIONS } = require('./g38HudSettings.cjs');
const crcTable = Array.from({length:256}, (_, n) => {
  for (let i=0;i<8;i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function png(image, bgra) {
  const step = bgra ? 3 : 1;
  const w = Math.floor(image.width/step), h = Math.floor(image.height/step);
  const stride = 1+w*3, raw = Buffer.alloc(stride*h);
  for (let y=0;y<h;y++) {
    for (let x=0;x<w;x++) {
      const from = (y*step*image.width+x*step)*4, to = y*stride+1+x*3;
      raw[to] = image.rgba[from+(bgra ? 2 : 0)];
      raw[to+1] = image.rgba[from+1];
      raw[to+2] = image.rgba[from+(bgra ? 0 : 2)];
    }
  }
  function chunk(type, bytes) {
    const header = Buffer.alloc(8), tail = Buffer.alloc(4);
    header.writeUInt32BE(bytes.length,0);
    header.write(type,4,'ascii');
    let crc = -1;
    for (const part of [header.slice(4),bytes]) {
      for (const byte of part) crc = (crc >>> 8) ^ crcTable[(crc ^ byte)&255];
    }
    tail.writeUInt32BE((~crc)>>>0,0);
    return Buffer.concat([header,bytes,tail]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w,0);
  ihdr.writeUInt32BE(h,4);
  ihdr[8]=8;
  ihdr[9]=2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),
    chunk('IDAT',zlib.deflateSync(raw,{level:1})),chunk('IEND',Buffer.alloc(0))]);
}

// Use one grabber when the HUD and phone preview both need the center screen.
function shareCapture(open) {
  let hardware;
  const clients = new Set();
  return (size, write, fail, ready) => {
    const sub = {write,fail,ready,aligned:!hardware};
    clients.add(sub);
    try {
      if (!hardware) hardware = open(size,
        bytes => clients.forEach(client => { if (client.aligned) client.write(bytes); }),
        () => {
          hardware = null;
          const failed = Array.from(clients);
          clients.clear();
          failed.forEach(client => client.fail());
        },
        () => clients.forEach(client => {
          if (client.aligned) client.ready();
          client.aligned = true;
        }));
    } catch (error) {
      clients.delete(sub);
      throw error;
    }
    return {close() {
      clients.delete(sub);
      if (!clients.size && hardware) {
        hardware.close();
        hardware = null;
      }
    }};
  };
}

function createPhoneCalibration(options) {
  const {capture,secondMap,settings,save,performance} = options;
  const page = fs.readFileSync(path.join(__dirname,'phone-calibration.html'));
  const chooseAddress = options.address || (() => {
    const hotspot = os.networkInterfaces().wlan_bridge || [];
    const ip = hotspot.find(entry => entry.family === 'IPv4' && !entry.internal);
    return ip && ip.address;
  });
  let session;

  function stopCapture(active) {
    clearTimeout(active.idle);
    if (active.capture) active.capture.close();
    active.capture = null;
    active.picture = null;
  }

  function centerPicture(active) {
    clearTimeout(active.idle);
    active.idle = setTimeout(() => stopCapture(active),5000);
    if (!active.capture) {
      const reader = new FrameReader(width,height,frame => {
        if (!active.picture || Date.now()-active.picture.at >= 850) {
          active.picture = {body:png({width,height,rgba:frame},true),at:Date.now()};
        }
      });
      active.capture = capture({width,height},bytes => reader.push(bytes),() => stopCapture(active),() => {});
    }
    return active.picture && Date.now()-active.picture.at < 2000 ? active.picture.body : null;
  }

  function close() {
    if (!session) return;
    const active = session;
    session = null;
    clearTimeout(active.expiry);
    stopCapture(active);
    if (performance) performance.stop('phoneClosed');
    active.server.close();
    active.sockets.forEach(socket => socket.destroy());
  }

  function handle(active, req, res) {
    const send = (code,type,body) => {
      if (res.writableEnded || res.finished) return;
      res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; connect-src 'self'; img-src blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'"});
      res.end(body);
    };
    const json = (code,value) => send(code,'application/json; charset=utf-8',JSON.stringify(value));
    if (session !== active || req.headers.host !== active.host) return json(403,{error:'配对已关闭或地址无效'});
    if (req.method==='GET' && req.url==='/') return send(200,'text/html; charset=utf-8',page);
    if (req.headers.authorization !== 'Bearer '+active.token) return json(403,{error:'请重新扫描车机二维码'});
    if (req.method==='GET' && req.url==='/settings') return json(200,settings());
    if (performance && req.method==='GET' && req.url==='/performance') return json(200,performance.report());
    const command = /^\/performance\/(raw|formatted|stop|reset)$/.exec(req.url);
    if (performance && req.method==='POST' && command) {
      if (req.headers.origin !== 'http://'+active.host) return json(403,{error:'请求来源无效'});
      try {
        performance.command(command[1]);
        stopCapture(active);
        return json(200,performance.report());
      } catch (error) { return json(409,{error:error.message}); }
    }
    if (req.method==='GET' && /^\/frame\/(center|junction)$/.test(req.url)) {
      if (performance && performance.report().active) return json(409,{error:'性能测试中，暂暂停手机取帧'});
      try {
        let picture;
        if (req.url==='/frame/junction') {
          stopCapture(active);
          const image = secondMap && secondMap.image(full);
          picture = image && png(image,false);
        } else picture = centerPicture(active);
        return picture ? send(200,'image/png',picture) : json(503,{error:req.url==='/frame/junction'
          ? '等待第二路地图首帧' : '等待中控画面'});
      } catch (_) { return json(503,{error:'取帧暂不可用'}); }
    }
    if (req.method==='POST' && req.url==='/settings') {
      if (performance && performance.report().active) return json(409,{error:'请先结束本轮性能测试'});
      if (req.headers.origin !== 'http://'+active.host ||
          req.headers['content-type'] !== 'application/json') return json(403,{error:'请求来源无效'});
      let body = '';
      req.setEncoding('utf8');
      req.on('data',chunk => {
        body += chunk;
        if (body.length>2048) req.destroy();
      });
      req.on('end',() => {
        if (session !== active) return json(403,{error:'配对已关闭'});
        if (performance && performance.report().active) return json(409,{error:'请先结束本轮性能测试'});
        try {
          const value = JSON.parse(body);
          if (!EDITABLE_REGIONS.includes(value.region)) throw Error('未知选区');
          json(200,save(value));
        } catch (_) { json(400,{error:'选区无效或设置保存失败'}); }
      });
      req.on('error',()=>{});
      return;
    }
    json(404,{error:'页面不存在'});
  }

  return {
    open() {
      close();
      const address = chooseAddress();
      if (!address) throw Error('请连接车载热点后再开启手机设置');
      const active = {token:crypto.randomBytes(16).toString('hex'),sockets:new Set(),url:null,
        status:'正在开启手机设置'};
      session = active;
      active.server = http.createServer((req,res) => handle(active,req,res));
      active.server.maxConnections = 6;
      active.server.setTimeout(5000,socket => socket.destroy());
      active.server.on('connection',socket => {
        active.sockets.add(socket);
        socket.on('close',()=>active.sockets.delete(socket));
      });
      active.server.on('error',() => { active.status='手机设置无法监听车载热点'; });
      active.server.listen(options.port === undefined ? 8471 : options.port,address,() => {
        if (session !== active) return;
        active.host = address+':'+active.server.address().port;
        active.url = 'http://'+active.host+'/#t='+active.token;
        active.status='扫码后切回高德导航 · 10 分钟内有效';
      });
      active.expiry = setTimeout(close,10*60*1000);
    },
    info:()=>session,
    close
  };
}

module.exports = {createPhoneCalibration,shareCapture,png};
