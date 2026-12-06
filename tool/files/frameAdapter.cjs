'use strict';
// Codex: portable raw BGRA framing and viewport-relative colour ROI adapter.
// Offline prototype only. No capture process, vehicle connection or installation.
function FrameReader(width, height, onFrame) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width*height > 1920*1080) throw Error('invalid-frame-size');
  this.width=width;this.height=height;this.frameBytes=width*height*4;this.frame=null;this.offset=0;this.seq=0;this.onFrame=onFrame;
}
FrameReader.prototype.reset=function(){this.offset=0;this.seq=0;this.frame=null;};
FrameReader.prototype.push=function(chunk){
  if(!Buffer.isBuffer(chunk))throw Error('invalid-chunk');
  var offset=0;
  while(offset<chunk.length){
    if(!this.frame)this.frame=Buffer.allocUnsafe(this.frameBytes);
    var n=Math.min(this.frame.length-this.offset,chunk.length-offset);
    chunk.copy(this.frame,this.offset,offset,offset+n);offset+=n;this.offset+=n;
    if(this.offset===this.frame.length){this.offset=0;this.seq++;this.onFrame(this.frame,this.seq);}
  }
};
// Call synchronously in onFrame: source storage is reused on the next push.
function cropBgra(source, width, height, viewport, roi, limit) {
  if(!Buffer.isBuffer(source)||source.length!==width*height*4)throw Error('invalid-source');
  var v=viewport||{x:0,y:0,w:width,h:height};
  if(![v.x,v.y,v.w,v.h].every(Number.isInteger)||v.x<0||v.y<0||v.w<1||v.h<1||v.x+v.w>width||v.y+v.h>height)throw Error('invalid-viewport');
  if(!roi||![roi.x,roi.y,roi.w,roi.h].every(Number.isFinite)||roi.x<0||roi.y<0||roi.w<=0||roi.h<=0||roi.x+roi.w>100||roi.y+roi.h>100)throw Error('invalid-roi');
  var x=v.x+Math.floor(v.w*roi.x/100),y=v.y+Math.floor(v.h*roi.y/100);
  var right=v.x+Math.min(v.w,Math.ceil(v.w*(roi.x+roi.w)/100)),bottom=v.y+Math.min(v.h,Math.ceil(v.h*(roi.y+roi.h)/100));
  var sw=right-x,sh=bottom-y;
  limit=limit||{w:256,h:256};
  if(![limit.w,limit.h].every(Number.isInteger)||limit.w<1||limit.h<1||limit.w>256||limit.h>256)throw Error('invalid-output-limit');
  var scale=Math.min(1,limit.w/sw,limit.h/sh),w=Math.max(1,Math.floor(sw*scale)),h=Math.max(1,Math.floor(sh*scale));
  var rgba=new Uint8ClampedArray(w*h*4);
  for(var oy=0;oy<h;oy++)for(var ox=0;ox<w;ox++){
    var sx=x+Math.min(sw-1,Math.floor((ox+.5)*sw/w)),sy=y+Math.min(sh-1,Math.floor((oy+.5)*sh/h));
    var a=(sy*width+sx)*4,b=(oy*w+ox)*4;
    rgba[b]=source[a+2];rgba[b+1]=source[a+1];rgba[b+2]=source[a];rgba[b+3]=255;
  }
  return {rgba:rgba,width:w,height:h,sourceRect:{x:x,y:y,w:sw,h:sh}};
}
module.exports={FrameReader:FrameReader,cropBgra:cropBgra};
