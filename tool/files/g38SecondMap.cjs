'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const cp = require('child_process');
const width = 544, height = 240;
const pixels = width * height;
const frameSize = pixels * 3 / 2;
const binary = '/var/opt/waze-on-cluster/current/waze-on-cluster';

function cropAtlas(atlas, roi) {
  const x = Math.floor(width * roi.x / 100), y = Math.floor(height * roi.y / 100);
  const w = Math.min(width-x, Math.max(1, Math.round(width*roi.w/100)));
  const h = Math.min(height-y, Math.max(1, Math.round(height*roi.h/100)));
  const rgba = Buffer.alloc(w*h*4);
  const byte = v => Math.max(0, Math.min(255, v >> 8));
  for (let row=0; row<h; row++) {
    for (let col=0; col<w; col++) {
      const px=x+col, py=y+row, out=(row*w+col)*4;
      const luma=298*(atlas[py*width+px]-16)+128;
      const uv=pixels+(py>>1)*width+(px>>1);
      const u=atlas[uv]-128, v=atlas[uv+width/2]-128;
      rgba[out]=byte(luma+409*v);
      rgba[out+1]=byte(luma-100*u-208*v);
      rgba[out+2]=byte(luma+516*u);
      rgba[out+3]=255;
    }
  }
  return {width:w,height:h,rgba};
}

// Local sink for the second AVB subscriber. Only this private socket receives
// its renderer messages. The existing instrument-cluster renderer stays live.
function receive(socket, update) {
  let pending=Buffer.alloc(0), ref=0, frame=null;
  const reply = message => {
    const body=Buffer.from(JSON.stringify(message));
    const header=Buffer.alloc(5);
    header.writeUInt32LE(body.length+1,0);
    header[4]=74;
    socket.write(Buffer.concat([header,body]));
  };
  function packet(p) {
    if (p[0]===70) {
      if (!ref || p.length!==15+frameSize || p.readUInt32LE(1)!==ref || p.readUInt16LE(13)!==0)
        throw Error('invalid map frame');
      frame=p.slice(15);
      update(frame);
      return;
    }
    if (p[0]!==74 || p.length>8192) throw Error('invalid map message');
    const j=JSON.parse(p.toString('utf8',1));
    if (j.op==='hello') reply({ev:'hello',proto:1,backend:'id7',targets:'map:544x240',repeat:1});
    if (j.op==='layer') {
      if (j.target!=='map' || j.kind!=='video' || j.vw!==width || j.vh!==height)
        throw Error('unexpected map layer');
      ref=j.ref; frame=null; update(null);
      reply({ev:'layer',ref,state:'shown',reason:''});
    }
    if (j.op==='status') reply({ev:'status',text:'G38 map reader'});
    if (j.ref!==ref) return;
    if (j.op==='repeat' && frame) update(frame);
    if (j.op==='drop' || (j.op==='set' && j.visible===0)) {
      frame=null; update(null);
      if (j.op==='drop') ref=0;
    }
  }
  socket.on('error',()=>{});
  socket.on('data', chunk=>{
    try {
      pending=pending.length ? Buffer.concat([pending,chunk]) : chunk;
      while (pending.length>=4) {
        const len=pending.readUInt32LE(0);
        if (len<1 || len>frameSize+15) throw Error('invalid message size');
        if (pending.length<len+4) break;
        packet(pending.slice(4,4+len));
        pending=pending.slice(4+len);
      }
    } catch (_) { socket.destroy(); }
  });
}

function openSecondMap(root) {
  const dir=fs.mkdtempSync(path.join(root,'map-'));
  const sink=path.join(dir,'frames.sock');
  const probeDir=path.join(dir,'probe');
  fs.mkdirSync(probeDir,0o700);
  let delivered=0;
  let socket, child, timer, frame, arrival, stamp=0, closed=false, status='等待第二路地图';
  const server=net.createServer(peer=>{
    if (closed || socket) return peer.destroy();
    socket=peer; status='第二路解码器已连接 · 等待地图首帧';
    receive(peer,value=>{frame=value; stamp=Date.now(); if(value) {
      arrival=process.hrtime(); delivered++; status='第二路画面已中断';
    }});
    peer.on('close',()=>{socket=null;frame=null;});
  });
  function start() {
    if (closed) return;
    try {fs.unlinkSync(path.join(probeDir,'probe.txt'));} catch (_) {}
    const config={render_socket:sink,socket_path:path.join(dir,'ctl.sock'),socket_mode:'0600',
      fifo_path:path.join(probeDir,'input'),carplay_group:'',udp_port:0,tex_size:'544x240',picture_fps:4,target_fps:4,hud_fps:4,
      cluster:1,hud:0,hide_bmw_guidance:0,log_file:'',state_file:path.join(dir,'guide'),
      map_state_file:path.join(dir,'state'),features_file:path.join(dir,'features')};
    const args=[];
    Object.keys(config).forEach(k=>args.push('-s',k+'='+config[k]));
    status='正在启动第二路解码器';
    child=cp.spawn(binary,args,{stdio:['ignore','ignore','pipe']});
    let lastError='';
    child.stderr.on('data',bytes=>{
      const lines=bytes.toString().trim().split(/\r?\n/);
      for (const line of lines) {
        if (/fail|error|denied|unknown key|keyframe|refused/i.test(line)) {
          lastError=line.slice(-96);
          status='第二路 · '+lastError;
        }
      }
    });
    child.on('error',e=>{status=e.code==='ENOENT'?'缺少 Waze 仪表地图组件':'第二路解码启动失败';});
    child.once('close',code=>{child=null;frame=null; if(code>=0 && !closed) status='第二路解码器退出 '+code+' '+lastError;
      if (!closed) timer=setTimeout(start,30000);
      else cleanup();
    });
  }
  function cleanup() {
    for (const name of ['ctl.sock','frames.sock']) {
      try {fs.unlinkSync(path.join(dir,name));} catch (_) {}
    }
    for (const name of ['input','probe.txt','probe.txt.tmp','status.json','status.json.tmp']) {
      try {fs.unlinkSync(path.join(probeDir,name));} catch (_) {}
    }
    try {fs.rmdirSync(probeDir);} catch (_) {}
    try {fs.rmdirSync(dir);} catch (_) {}
  }
  server.on('error',()=>{status='第二路本地取帧接口失败';});
  server.listen(sink,start);
  function counters() {
    const result={delivered,decoderPid:child && child.pid};
    if (child) {
      try {
        const report=fs.readFileSync(path.join(probeDir,'probe.txt'),'utf8');
        const packets=/^rtp: packets=(\d+)/m.exec(report);
        const decoded=/^decoder: .*?\((\d+) frames decoded\)/m.exec(report);
        if (packets) result.rtpPackets=Number(packets[1]);
        if (decoded) result.decoded=Number(decoded[1]);
      } catch (_) {}
    }
    return result;
  }
  return {
    image(roi) {return frame && Date.now()-stamp<2000 ? cropAtlas(frame,roi) : null;},
    latest() {
      if (!frame) return null;
      return {sequence:delivered, arrival, expired:Date.now()-stamp>=2000};
    },
    counters,
    status() {
      const data=counters();
      if (data.rtpPackets!==undefined && data.decoded!==undefined) {
        return '二路收包 '+data.rtpPackets+' · 解码 '+data.decoded+' · 已交付 '+delivered;
      }
      return status;
    },
    close() {closed=true; clearTimeout(timer); if(socket) socket.destroy();
      server.close(); if(child) child.kill('SIGTERM'); else cleanup();}
  };
}
module.exports={openSecondMap,cropAtlas,receive};
