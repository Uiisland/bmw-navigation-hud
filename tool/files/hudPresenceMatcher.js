/**
 * hudPresenceMatcher.js — **校准样本匹配器**（候选，未部署）。
 *
 * 作者：DeepSeek（本轮实际执行测试）。
 *
 * ## 它是什么，不是什么（如实表述）
 * **不是**通用语义识别，**不是** OCR。
 * 它是"**校准样本匹配**"：用户在校准面板对某 ROI 明确标注"当前有提示 / 无提示"，
 * 本模块只提取**有界、低维、无文本**的像素特征做保守比对。
 *
 * ## 相对初审的加强
 *  - **真实直方图**：亮度 16 bin + 边缘方向 4 bin（不再由均值推导假分位）；
 *  - **空间结构**：3x3 网格的局部亮度 + 局部边缘能量（可区分"图标在中间、
 *    周边是路网"这类**排列差异**，而不是只看全局统计）；
 *  - **局部梯度**：按方向分桶的梯度幅值比例；
 *  - 匹配必须**同时**满足三条：
 *      1) 绝对分离 `sep >= MIN_ABS_SEPARATION`
 *      2) 相对优势 `dPos/(dPos+dNeg) <= 1 - MARGIN`
 *      3) 保守半径 `dPos <= posRadius`（由正类自身离散度决定）
 *    任一不满足 -> `unknown`（隐藏）。**不是**"比谁更近"就判有。
 *
 * ## 隐私与有界
 * 特征只在内存；不落盘、不进 storage、不发网络、不写 console；
 * 维度固定，样本数有上限，只读已存在的小 canvas。
 */

(function (root) {
  'use strict';

  /* ------------------------------ 常量 ------------------------------ */

  const LUM_BINS = 16;
  const GRAD_BINS = 4;
  const GRID = 3;
  const FEATURE_DIM = LUM_BINS + GRAD_BINS + GRID * GRID * 2 + 5;

  const MAX_SAMPLES = 8;
  const MIN_SAMPLES_PER_CLASS = 2;

  const MIN_ABS_SEPARATION = 0.12;
  const MARGIN = 0.20;
  const RADIUS_FACTOR = 2.5;
  const MIN_POS_RADIUS = 0.08;
  /* 半径上限：防止 spread 很大时把任意帧都算"靠近" */
  const MAX_POS_RADIUS = 0.55;
  const MAX_NEG_RADIUS = 0.55;
  const MAX_SAMPLE_PIXELS = 4096;

  /* ------------------------------ 特征 ------------------------------ */

  function extractFeatures(rgba, w, h) {
    if (!rgba || !(w > 0) || !(h > 0)) return null;
    const n = w * h;
    if (n <= 0 || rgba.length < n * 4) return null;

    const lumHist = new Float64Array(LUM_BINS);
    const gradHist = new Float64Array(GRAD_BINS);
    const cellLum = new Float64Array(GRID * GRID);
    const cellEdge = new Float64Array(GRID * GRID);
    const cellCount = new Float64Array(GRID * GRID);

    let total = 0, edgeSum = 0, brightCnt = 0;
    let sumR = 0, sumG = 0, sumB = 0;

    const step = Math.max(1, Math.ceil(Math.sqrt(n / MAX_SAMPLE_PIXELS)));

    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const o = (y * w + x) * 4;
        const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
        const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        total++;
        sumR += r / 255; sumG += g / 255; sumB += b / 255;

        let bin = Math.floor(l * LUM_BINS);
        if (bin < 0) bin = 0;
        if (bin >= LUM_BINS) bin = LUM_BINS - 1;
        lumHist[bin] += 1;
        if (l > 0.72) brightCnt++;

        let gx = Math.floor(x / w * GRID); if (gx >= GRID) gx = GRID - 1;
        let gy = Math.floor(y / h * GRID); if (gy >= GRID) gy = GRID - 1;
        const ci = gy * GRID + gx;
        cellLum[ci] += l;
        cellCount[ci] += 1;

        if (x + step < w && y + step < h) {
          const o2 = (y * w + (x + step)) * 4;
          const o3 = ((y + step) * w + x) * 4;
          const l2 = (0.299 * rgba[o2] + 0.587 * rgba[o2 + 1] + 0.114 * rgba[o2 + 2]) / 255;
          const l3 = (0.299 * rgba[o3] + 0.587 * rgba[o3 + 1] + 0.114 * rgba[o3 + 2]) / 255;
          const dgx = l2 - l;
          const dgy = l3 - l;
          const mag = Math.sqrt(dgx * dgx + dgy * dgy);
          edgeSum += mag;
          cellEdge[ci] += mag;
          const ang = Math.atan2(dgy, dgx);
          let gb = Math.floor(((ang + Math.PI) / (2 * Math.PI)) * GRAD_BINS);
          if (gb < 0) gb = 0;
          if (gb >= GRAD_BINS) gb = GRAD_BINS - 1;
          gradHist[gb] += mag;
        }
      }
    }
    if (total <= 0) return null;

    const f = [];
    for (let i = 0; i < LUM_BINS; i++) f.push(lumHist[i] / total);

    let gsum = 0;
    for (let i = 0; i < GRAD_BINS; i++) gsum += gradHist[i];
    for (let i = 0; i < GRAD_BINS; i++) f.push(gsum > 0 ? gradHist[i] / gsum : 0);

    for (let i = 0; i < GRID * GRID; i++) {
      f.push(cellCount[i] > 0 ? cellLum[i] / cellCount[i] : 0);
    }
    let maxEdge = 1e-9;
    for (let i = 0; i < GRID * GRID; i++) if (cellEdge[i] > maxEdge) maxEdge = cellEdge[i];
    for (let i = 0; i < GRID * GRID; i++) f.push(cellEdge[i] / maxEdge);

    f.push(sumR / total);
    f.push(sumG / total);
    f.push(sumB / total);
    f.push(brightCnt / total);
    f.push(edgeSum / total);

    return f;
  }

  function dist(a, b) {
    let s = 0;
    for (let i = 0; i < FEATURE_DIM; i++) {
      const d = a[i] - b[i];
      s += d * d;
    }
    return Math.sqrt(s / FEATURE_DIM);
  }

  function centroid(list) {
    const c = new Array(FEATURE_DIM).fill(0);
    if (!list.length) return c;
    for (const f of list) for (let i = 0; i < FEATURE_DIM; i++) c[i] += f[i];
    for (let i = 0; i < FEATURE_DIM; i++) c[i] /= list.length;
    return c;
  }

  function spread(list, c) {
    if (list.length <= 1) return 0;
    let s = 0;
    for (const f of list) s += dist(f, c);
    return s / list.length;
  }

  /* ------------------------------ 单区域匹配器 ------------------------------ */

  function createRegionMatcher() {
    const samples = { pos: [], neg: [] };
    let layoutSig = null;
    let last = { matched: false, confident: false, reason: 'no-samples' };

    function reset() {
      samples.pos.length = 0;
      samples.neg.length = 0;
      layoutSig = null;
      last = { matched: false, confident: false, reason: 'reset' };
    }

    function sigOf(roi, srcW, srcH) {
      if (!roi || !(srcW > 0) || !(srcH > 0)) return null;
      return [
        +(roi.x / srcW).toFixed(4), +(roi.y / srcH).toFixed(4),
        +(roi.w / srcW).toFixed(4), +(roi.h / srcH).toFixed(4),
      ].join(',');
    }

    function addSample(label, rgba, w, h, roi, srcW, srcH) {
      if (label !== 'pos' && label !== 'neg') return { ok: false, reason: 'bad-label' };
      const f = extractFeatures(rgba, w, h);
      if (!f) return { ok: false, reason: 'bad-frame' };
      const sig = sigOf(roi, srcW, srcH);
      if (!sig) return { ok: false, reason: 'bad-layout' };
      if (layoutSig !== null && layoutSig !== sig) {
        samples.pos.length = 0;
        samples.neg.length = 0;
      }
      layoutSig = sig;
      const arr = label === 'pos' ? samples.pos : samples.neg;
      if (arr.length >= MAX_SAMPLES) arr.shift();
      arr.push(f);
      return { ok: true, counts: { pos: samples.pos.length, neg: samples.neg.length } };
    }

    function decide(rgba, w, h, roi, srcW, srcH) {
      const f = extractFeatures(rgba, w, h);
      if (!f) { last = { matched: false, confident: false, reason: 'bad-frame' }; return last; }
      const sig = sigOf(roi, srcW, srcH);
      if (!sig) { last = { matched: false, confident: false, reason: 'bad-layout' }; return last; }
      if (layoutSig !== null && layoutSig !== sig) {
        samples.pos.length = 0;
        samples.neg.length = 0;
        layoutSig = sig;
        last = { matched: false, confident: false, reason: 'layout-changed' };
        return last;
      }
      if (samples.pos.length < MIN_SAMPLES_PER_CLASS || samples.neg.length < MIN_SAMPLES_PER_CLASS) {
        last = { matched: false, confident: false, reason: 'samples-incomplete' };
        return last;
      }

      // Keep labelled appearances as separate prototypes: averaging different
      // arrow counts/layouts can create an appearance that was never labelled.
      function nearest(list) {
        let index = 0, distance = Infinity;
        for (let i = 0; i < list.length; i++) {
          const d = dist(f, list[i]);
          if (d < distance) { distance = d; index = i; }
        }
        return { feature: list[index], distance, list, index };
      }
      const positive = nearest(samples.pos);
      const negative = nearest(samples.neg);
      const sep = dist(positive.feature, negative.feature);
      if (!(sep >= MIN_ABS_SEPARATION)) {
        last = { matched: false, confident: false, reason: 'separation-too-small' };
        return last;
      }

      const dPos = positive.distance;
      const dNeg = negative.distance;
      const total = dPos + dNeg;
      if (!(total > 0)) { last = { matched: false, confident: false, reason: 'degenerate' }; return last; }

      /* 正/负各自半径：基于本类 spread，并加**上限** */
      // The closest same-class neighbour defines a local radius, rather than
      // letting a distant appearance inflate the radius of the entire class.
      function localSpread(prototype) {
        let closest = Infinity;
        for (let i = 0; i < prototype.list.length; i++) {
          if (i !== prototype.index) closest = Math.min(closest,
            dist(prototype.feature, prototype.list[i]));
        }
        return Number.isFinite(closest) ? closest : 0;
      }
      const posSpread = localSpread(positive);
      const negSpread = localSpread(negative);
      const posRadius = Math.min(MAX_POS_RADIUS,
        Math.max(MIN_POS_RADIUS, posSpread * RADIUS_FACTOR));
      const negRadius = Math.min(MAX_NEG_RADIUS,
        Math.max(MIN_POS_RADIUS, negSpread * RADIUS_FACTOR));

      const withinPos = dPos <= posRadius;
      const withinNeg = dNeg <= negRadius;
      const ratio = dPos / total;      // 越小越像"有"

      /* 1) 阳性：明显优势（<= 0.5 - MARGIN）且在正类半径内 */
      if (ratio <= (0.5 - MARGIN) && withinPos) {
        last = { matched: true, confident: true, reason: 'match-positive' };
        return last;
      }

      /* 2) 确定阴性：靠近负类 + 明显更近负类（ratio >= 0.5 + MARGIN） */
      if (ratio >= (0.5 + MARGIN) && withinNeg) {
        last = { matched: false, confident: true, reason: 'known-negative' };
        return last;
      }

      /* 3) 与两类都远 / 优势不足 -> unknown（绝不冒充阴性） */
      var why = 'unknown';
      if (!withinPos && !withinNeg) why = 'far-from-both';
      else if (ratio > (0.5 - MARGIN) && ratio < (0.5 + MARGIN)) why = 'insufficient-margin';
      else if (!withinPos && withinNeg) why = 'outside-pos-radius';
      else if (withinPos && !withinNeg) why = 'outside-neg-radius';
      last = { matched: false, confident: false, reason: why };
      return last;
    }

    function snapshot() {
      return {
        posCount: samples.pos.length,
        negCount: samples.neg.length,
        layoutSig,
        lastDecision: {
          matched: last.matched, confident: last.confident, reason: last.reason,
        },
      };
    }

    return { addSample, decide, reset, snapshot };
  }

  /* ------------------------------ 稳定门控 ------------------------------ */

  function createStabilityGate(opts) {
    const o = opts || {};
    const need = Number.isInteger(o.need) && o.need > 0 ? o.need : 3;
    const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : 1200;
    let streak = 0;
    let showing = false;
    let lastOkAt = 0;

    return {
      update(decision, nowMs) {
        const now = Number.isFinite(nowMs) ? nowMs : 0;
        const ok = !!(decision && decision.matched === true && decision.confident === true);
        const prevOkAt = lastOkAt;
        /* 超时判定必须在累积之前，且**不能只在 showing 时判**：
           warmup（已攒 streak 但还没显示）期间出现长间隔，也必须重置，
           否则两帧 100/200 后隔 1800ms 的第三帧会被当成"连续"而直接显示。 */
        const hadProgress = streak > 0 || showing;
        const timedOut = hadProgress && (now - prevOkAt) > timeoutMs;
        if (ok) { streak += 1; lastOkAt = now; } else { streak = 0; }
        // 超时：立即隐藏，且 streak 重建为 1（当前帧只算新序列的第一帧，
        // 不能因为之前的累积在下一帧就直接恢复显示）
        if (timedOut) { showing = false; streak = ok ? 1 : 0; }   // 当前帧只算新序列第 1 帧
        let next = showing;
        if (!timedOut && ok && streak >= need) next = true;
        if (!ok) next = false;
        const changed = next !== showing;
        showing = next;
        return { show: showing, changed, streak };
      },
      reset() { streak = 0; showing = false; lastOkAt = 0; },
      snapshot() { return { streak, showing, lastOkAt }; },
    };
  }

function detectArrowRow(bytes,w,h,background){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<16||h<12||w*h>262144||!bytes||bytes.length!==w*h*4)return {show:false,reason:'invalid-frame'};
 const adaptive=background !== undefined;
 const threshold=adaptive ? background+12 : 38;
 const mask=new Uint8Array(w*h);let dark=0;
 for(let i=0;i<w*h;i++){
  const r=bytes[4*i],g=bytes[4*i+1],b=bytes[4*i+2],a=bytes[4*i+3]/255;
  const hi=Math.max(r,g,b),lo=Math.min(r,g,b),lum=(r+g+b)/3*a;
  if(lum<(adaptive ? background+10 : 38))dark++;
  if(lum>=threshold&&hi-lo<=Math.max(adaptive ? 17 : 20,hi*.22))mask[i]=1;
 }
 if(dark/(w*h)<.60)return {show:false,reason:'not-dark-strip',arrowLike:0};
 const seen=new Uint8Array(w*h),components=[];
 for(let start=0;start<mask.length;start++){
  if(!mask[start]||seen[start])continue;
  const queue=[start];seen[start]=1;let minX=w,minY=h,maxX=0,maxY=0;
  for(let n=0;n<queue.length;n++){
   const i=queue[n],x=i%w,y=Math.floor(i/w);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;
    const j=yy*w+xx;if(mask[j]&&!seen[j]){seen[j]=1;queue.push(j);}
   }
  }
  const cw=maxX-minX+1,ch=maxY-minY+1;
  if(ch<h*(adaptive ? .23 : .30)||ch>h*.95||cw<3||cw>w*.30||
      ch/cw<(adaptive ? .45 : .65)||ch/cw>7)continue;
  const rows=new Array(ch).fill(0),lefts=new Array(ch).fill(w),rights=new Array(ch).fill(-1);
  for(const i of queue){
   const y=Math.floor(i/w)-minY,x=i%w;rows[y]++;
   lefts[y]=Math.min(lefts[y],x);rights[y]=Math.max(rights[y],x);
  }
  const head=rows.slice(0,Math.ceil(ch*.50)),tail=rows.slice(Math.floor(ch*.65));
  const headMax=Math.max(...head),tailMean=tail.reduce((a,b)=>a+b,0)/tail.length;
  const narrowTip=rows.slice(0,Math.max(1,Math.floor(ch*.08))).reduce((a,b)=>a+b,0)/Math.max(1,Math.floor(ch*.08));
  // A tip is a solid small cap; separated stems of H-like text are not a tip.
  let splitTip=false;
  for(let y=0;y<Math.max(1,Math.floor(ch*.08));y++){
   if(rights[y]-lefts[y]+1-rows[y]>2)splitTip=true;
  }
  // Evidence of a flared arrow head connected to a sustained narrower shaft.
  const upright=!splitTip&&headMax>=tailMean*1.30&&headMax>=narrowTip*1.3&&tailMean>=1&&headMax>=4;
  let side=false, bright=0;
  if(adaptive){
   const columns=new Array(cw).fill(0);
   for(const i of queue){
    columns[i%w-minX]++;
    if((bytes[i*4]+bytes[i*4+1]+bytes[i*4+2])/3>=background+40)bright++;
   }
   // A bent or horizontal arrow has a narrow tip followed by a broad head.
   function sideHead(profile){
    const apex=Math.max(...profile.slice(0,Math.max(2,Math.ceil(cw*.48))));
    const shaft=profile.slice(Math.ceil(cw*.5),Math.max(Math.ceil(cw*.5)+1,Math.ceil(cw*.8)));
    const mid=shaft.reduce((a,b)=>a+b,0)/shaft.length;
    return apex>=4&&apex>=profile[0]*1.5&&mid>=1&&apex>=mid*1.3;
   }
   side=bright>=queue.length*.25&&(sideHead(columns)||sideHead(columns.reverse()));
  }
  if(!upright&&!side)continue;
  components.push({x:(minX+maxX)/2,y:(minY+maxY)/2,height:ch,width:cw,
   bright:bright>=queue.length*.25});
 }
 components.sort((a,b)=>a.x-b.x);
 let bestRow=[];
 for(const anchor of components){
  const row=components.filter(c=>Math.abs(c.y-anchor.y)<=Math.max(c.height,anchor.height)*(adaptive ? .38 : .22)&&Math.min(c.height,anchor.height)/Math.max(c.height,anchor.height)>=(adaptive ? .52 : .65));
  // Spatially distinct, aligned candidates; never infer lane count/direction.
  if(row.length>=2 && row.length>bestRow.length && (!adaptive||row.some(c=>c.bright)))bestRow=row;
 }
 const count=bestRow.length;
 const spans=bestRow.map(c=>({left:c.x-(c.width-1)/2,right:c.x+(c.width-1)/2}));
 return {spans,show:count>=2,reason:count>=2?'arrow-row':'no-arrow-row',arrowLike:components.length,aligned:count};
}


  // Strip only uniform letterbox rows, retaining padding around actual glyphs.
  function detectLaneStructure(bytes, w, h) {
    if (!bytes || !Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 12
        || w * h > 262144 || bytes.length !== w * h * 4) return {show:false,reason:'invalid-frame'};
    function contrast(y) {
      var lo=255,hi=0;
      for(var x=0;x<w;x++) {var i=(y*w+x)*4,v=(bytes[i]+bytes[i+1]+bytes[i+2])/3;lo=Math.min(lo,v);hi=Math.max(hi,v);}
      return hi-lo>20;
    }
    var top=0,bottom=h-1;
    while(top<bottom&&!contrast(top))top++;
    if(top===bottom&&!contrast(top))return detectArrowRow(bytes,w,h);
    while(bottom>top&&!contrast(bottom))bottom--;
    var pad=Math.max(2,Math.round((bottom-top+1)*.15));
    top=Math.max(0,top-pad);bottom=Math.min(h-1,bottom+pad);
    const strip=bytes.subarray(top*w*4,(bottom+1)*w*4), height=bottom-top+1;
    const standard=detectArrowRow(strip,w,height);
    if(standard.show || standard.reason==='invalid-frame')return standard;
    // Use the dominant dark background instead of an absolute gray threshold.
    const tones=new Uint32Array(64);
    for(let i=0;i<strip.length;i+=4){
      const r=strip[i],g=strip[i+1],b=strip[i+2],lum=(r+g+b)/3;
      if(lum<48&&Math.max(r,g,b)-Math.min(r,g,b)<=17)tones[Math.floor(lum/4)]++;
    }
    let bin=0;
    for(let i=1;i<12;i++)if(tones[i]>tones[bin])bin=i;
    if(tones[bin]+(tones[bin-1]||0)+tones[bin+1]<w*height*.55)return standard;
    const fallback=detectArrowRow(strip,w,height,bin*4+2);
    return fallback.show ? Object.assign(fallback,{reason:'contrast-arrow-row',lowContrast:true}) : standard;
  }

  const api = {
    detectLaneStructure,
    LUM_BINS, GRAD_BINS, GRID, FEATURE_DIM,
    MAX_SAMPLES, MIN_SAMPLES_PER_CLASS,
    MIN_ABS_SEPARATION, MARGIN, RADIUS_FACTOR, MIN_POS_RADIUS,
    MAX_SAMPLE_PIXELS,
    extractFeatures, dist, centroid, spread,
    createRegionMatcher, createStabilityGate,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WinPlayHudPresenceMatcher = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
