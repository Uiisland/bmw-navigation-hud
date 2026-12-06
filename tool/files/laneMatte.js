/**
 * laneMatte.js — 车道条背景透明化（纯函数，无 DOM / 无 IO / 无日志）。
 * 作者：DeepSeek（本任务实际执行）。
 *
 * 保留：白色/灰色/彩色推荐箭头、抗锯齿边缘（alpha 只减不增）。
 * 不做：全局亮度阈值、OCR、重画、修改入参。
 *
 * 背景可信度（不通过则**原样返回**，绝不动箭头）：
 *   - 边缘像素必须**主体统一**（众数占比足够高）
 *   - 背景不能是"最亮"的那一类（避免把白箭头选成背景）
 *   - 前景占比不能过大（前景占满说明这不是"背景+箭头"构图）
 *
 * 封闭孔洞：U 形箭头围住的黑底从边界不可达。
 * 处理方式：对**可信**背景色，额外清理"不可达但与之同色"的内部区域，
 * 但仅在它们成片且与边界背景色一致时执行；否则保留（保守）。
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WinPlayLaneMatte = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULTS = Object.freeze({
    tol: 26,
    soft: 18,
    seedSample: 3,
    maxSide: 256,
    bgModeMin: 0.55,      // 边缘众数最小占比（背景可信度）
    bgBrightMax: 210,     // 背景 V 上限：过亮则不认为是背景
    fgMaxRatio: 0.72,     // 前景占比上限：超过则视为前景占满
    holeMinArea: 12,      // 内部孔洞成一色的最小连通面积
    holeMaxRatio: 0.35,   // 孔洞总面积上限（再大就不像孔洞）
  });

  function dist2(r1, g1, b1, r2, g2, b2) {
    var dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  /** 边缘像素众数 = 背景色候选 */
  function estimateBackground(px, w, h, band) {
    var buckets = new Map();
    var b = Math.max(1, Math.min(band, Math.floor(Math.min(w, h) / 2)));
    var count = 0;
    function add(x, y) {
      var o = (y * w + x) * 4;
      var r = px[o] >> 4, g = px[o + 1] >> 4, bl = px[o + 2] >> 4;
      var k = r + ',' + g + ',' + bl;
      var e = buckets.get(k);
      if (e) { e.n += 1; e.rs += px[o]; e.gs += px[o + 1]; e.bs += px[o + 2]; }
      else buckets.set(k, { n: 1, rs: px[o], gs: px[o + 1], bs: px[o + 2] });
      count += 1;
    }
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (x < b || y < b || x >= w - b || y >= h - b) add(x, y);
      }
    }
    var best = null;
    buckets.forEach(function (e) { if (!best || e.n > best.n) best = e; });
    if (!best || count === 0) return null;
    // Nearby shades can land on opposite sides of a histogram bucket boundary.
    const red=best.rs/best.n, green=best.gs/best.n, blue=best.bs/best.n;
    let n=0, rs=0, gs=0, bs=0;
    buckets.forEach(e => {
      if (dist2(red,green,blue,e.rs/e.n,e.gs/e.n,e.bs/e.n)>12) return;
      n+=e.n;rs+=e.rs;gs+=e.gs;bs+=e.bs;
    });
    return {r:rs/n,g:gs/n,b:bs/n,mode:n/count};
  }

  function apply(rgba, w, h, opts) {
    var o = Object.assign({}, DEFAULTS, opts || {});
    if (!rgba || typeof rgba.length !== 'number') return { ok: false, reason: 'bad-rgba' };
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
      return { ok: false, reason: 'bad-size' };
    }
    /* 有界：防无界内存/耗时 */
    if (w > o.maxSide || h > o.maxSide) return { ok: false, reason: 'too-large' };
    if (rgba.length !== w * h * 4) return { ok: false, reason: 'size-mismatch' };

    var bg = estimateBackground(rgba, w, h, o.seedSample);
    if (!bg) return { ok: false, reason: 'no-background' };

    /* --- 背景可信度：不通过则原样返回 --- */
    if (!(bg.mode >= o.bgModeMin)) {
      return { ok: false, reason: 'bg-not-uniform' };
    }
    var bgV = Math.max(bg.r, bg.g, bg.b);
    if (bgV > o.bgBrightMax) {
      return { ok: false, reason: 'bg-too-bright' };
    }

    var out = new Uint8ClampedArray(rgba.length);
    out.set(rgba);                       // 先原样复制：alpha 只会被**减小**

    var total = w * h;
    var seen = new Uint8Array(total);
    var stack = [];
    for (var x = 0; x < w; x++) { stack.push(x, 0); stack.push(x, h - 1); }
    for (var y = 0; y < h; y++) { stack.push(0, y); stack.push(w - 1, y); }

    var cleared = 0, kept = 0, softN = 0;
    function visit(xx, yy) {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return;
      var idx = yy * w + xx;
      if (seen[idx]) return;
      seen[idx] = 1;
      var off = idx * 4;
      var d = dist2(rgba[off], rgba[off + 1], rgba[off + 2], bg.r, bg.g, bg.b);
      if (d <= o.tol) {
        out[off + 3] = 0;
        cleared += 1;
        stack.push(xx + 1, yy); stack.push(xx - 1, yy);
        stack.push(xx, yy + 1); stack.push(xx, yy - 1);
      } else if (d <= o.tol + o.soft) {
        var t = (d - o.tol) / o.soft;
        var a = Math.round(255 * t);
        /* alpha **只减不增** */
        if (a < out[off + 3]) out[off + 3] = a;
        softN += 1;
        stack.push(xx + 1, yy); stack.push(xx - 1, yy);
        stack.push(xx, yy + 1); stack.push(xx, yy - 1);
      } else {
        kept += 1;                       // 前景：不再向外扩
      }
    }
    while (stack.length) {
      var yy = stack.pop(), xx = stack.pop();
      visit(xx, yy);
    }

    /* --- 内部孔洞：不可达但与可信背景同色的成片区域（如 U 形箭头内黑底） --- */
    var holeFilled = 0;
    if (cleared > 0) {
      var visited = new Uint8Array(total);
      var holeAreas = 0;
      for (var i0 = 0; i0 < total; i0++) {
        if (seen[i0] || visited[i0]) continue;
        var off0 = i0 * 4;
        var d0 = dist2(rgba[off0], rgba[off0 + 1], rgba[off0 + 2], bg.r, bg.g, bg.b);
        if (d0 > o.tol) continue;         // 不是背景色，属于前景，跳过
        /* 收集该连通块 */
        var comp = [];
        var st2 = [i0];
        visited[i0] = 1;
        while (st2.length) {
          var p = st2.pop();
          comp.push(p);
          var px = p % w, py = (p - px) / w;
          var nb = [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]];
          for (var k = 0; k < nb.length; k++) {
            var nx = nb[k][0], ny = nb[k][1];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            var ni = ny * w + nx;
            if (visited[ni] || seen[ni]) continue;
            var no = ni * 4;
            var dnn = dist2(rgba[no], rgba[no + 1], rgba[no + 2], bg.r, bg.g, bg.b);
            if (dnn > o.tol) continue;
            visited[ni] = 1;
            st2.push(ni);
          }
        }
        /* 只清理成片的孔洞 */
        if (comp.length >= o.holeMinArea) {
          holeAreas += comp.length;
          if (holeAreas <= total * o.holeMaxRatio) {
            for (var c = 0; c < comp.length; c++) out[comp[c] * 4 + 3] = 0;
            holeFilled += comp.length;
          }
        }
      }
    }

    /* --- 前景占比过大：说明不是"背景+箭头"构图，原样返回 --- */
    var fgRatio = kept / total;
    if (fgRatio > o.fgMaxRatio && holeFilled === 0) {
      return { ok: false, reason: 'foreground-dominant' };
    }

    return {
      ok: true,
      rgba: out,
      stats: {
        w: w, h: h,
        bg: { r: Math.round(bg.r), g: Math.round(bg.g), b: Math.round(bg.b),
          mode: Math.round(bg.mode * 1000) / 1000 },
        cleared: cleared, soft: softN, kept: kept, holeFilled: holeFilled,
        fgRatio: Math.round(fgRatio * 1000) / 1000,
      },
    };
  }

  /** Formal lane output only: remove contain padding, key the strip background,
      then tighten transparent margins. Never alter source/classifier bytes. */
  function prepare(rgba, w, h, options) {
    if (!rgba || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1
        || w > 256 || h > 256 || rgba.length !== w*h*4) return {ok:false,reason:'invalid-frame'};
    function varied(y) {
      var lo=255,hi=0;
      for(var x=0;x<w;x++) {var i=(y*w+x)*4,v=(rgba[i]+rgba[i+1]+rgba[i+2])/3;lo=Math.min(lo,v);hi=Math.max(hi,v);}
      return hi-lo>24;
    }
    var first=0,last=h-1;
    while(first<last&&!varied(first))first++;
    if(first===last&&!varied(first))return {ok:false,reason:'no-lane-foreground'};
    while(last>first&&!varied(last))last--;
    // Exclude the outer contain bars before estimating the actual panel colour.
    var pad=2,top=Math.max(0,first-pad),bottom=Math.min(h-1,last+pad),height=bottom-top+1;
    var strip=new Uint8ClampedArray(w*height*4);
    for(var y=0;y<height;y++)for(var x=0;x<w*4;x++)strip[y*w*4+x]=rgba[(top+y)*w*4+x];
    var result=apply(strip,w,height,options);
    if(!result.ok)return result;
    var left=w,right=-1,upper=height,lower=-1;
    for(var y=0;y<height;y++)for(var x=0;x<w;x++){
      if(result.rgba[(y*w+x)*4+3]<=8)continue;
      left=Math.min(left,x);right=Math.max(right,x);upper=Math.min(upper,y);lower=Math.max(lower,y);
    }
    if(right<left||lower<upper)return {ok:false,reason:'no-lane-foreground'};
    left=Math.max(0,left-pad);right=Math.min(w-1,right+pad);
    upper=Math.max(0,upper-pad);lower=Math.min(height-1,lower+pad);
    var outW=right-left+1,outH=lower-upper+1,out=new Uint8ClampedArray(outW*outH*4);
    for(var y=0;y<outH;y++)for(var x=0;x<outW;x++){
      var from=((upper+y)*w+left+x)*4,to=(y*outW+x)*4;
      for(var c=0;c<4;c++)out[to+c]=result.rgba[from+c];
    }
    return {ok:true,rgba:out,width:outW,height:outH,crop:{x:left,y:top+upper,w:outW,h:outH},stats:result.stats};
  }

  return { apply: apply, prepare: prepare, DEFAULTS: DEFAULTS, _estimateBackground: estimateBackground };
}));
