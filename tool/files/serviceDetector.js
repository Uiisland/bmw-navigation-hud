/**
 * serviceDetector.js — 服务区卡片检测（纯函数，无 DOM / 无 IO / 无日志）。
 * 作者：DeepSeek（本任务实际执行）。
 *
 * **不 OCR**：不读任何文字、名称、数字、距离。
 * **不依赖固定文案/固定像素值**。
 *
 * 判定为两段式：
 *   1) **硬门槛**（缺任一即不可能为 card）：
 *      - 左右两侧各自存在高饱和绿面板，且左右均衡
 *      - 存在卡片形态证据（圆角边框 / 图标排布 / 下方距离排布）
 *      绿色缺失**不能**由其它项加权补偿。
 *   2) 形态打分（只在通过硬门槛后参与区分 card / uncertain）
 *
 * 结构证据来自真实卡片形态：
 *   - 圆角矩形边框：四条边有连续的浅色/深色直线，**四角缺失**（圆角）
 *   - 上部设施图标：上方存在多个小的、彼此分离的高亮块（离散簇）
 *   - 下部距离排布：下方存在横向连续笔画（数字/单位排布，不解析内容）
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WinPlayServiceDetector = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TH = Object.freeze({
    greenSatMin: 90,
    greenHueMin: 70,
    greenHueMax: 170,
    sideRatioMin: 0.05,      // 左右各自的最小绿色占比（硬门槛）
    balanceMin: 0.35,        // min/max 比例下限（硬门槛）
    edgeRunMin: 0.55,        // 边框直线覆盖率（硬门槛，四边平均）
    cornerMustBeEmpty: true, // 圆角：角上不应有边框色
    iconClustersMin: 2,      // 上部离散图标块数（硬门槛）
    distRunMin: 0.10,        // 下部横向笔画占比（硬门槛）
    blueHueMin: 185,        // 出口卡蓝色范围（度）
    blueHueMax: 265,
    blueSatMin: 70,
    blueVMin: 90,           // 蓝面板最低亮度：排除近黑背景被误当蓝
    panelVDiffMin: 18,      // 左右绿面板亮度差下限（硬门槛）
    panelHDiffMin: 12,      // 左右绿面板色调差下限（硬门槛，度）
    cardScoreMin: 0.62,
    uncertainLow: 0.42,
  });

  function rgb2hsv(r, g, b) {
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    var d = mx - mn;
    var s = mx === 0 ? 0 : Math.round((d / mx) * 255);
    var hDeg = 0;
    if (d !== 0) {
      if (mx === r) hDeg = 60 * (((g - b) / d) % 6);
      else if (mx === g) hDeg = 60 * ((b - r) / d + 2);
      else hDeg = 60 * ((r - g) / d + 4);
    }
    if (hDeg < 0) hDeg += 360;
    return { h: hDeg, s: s, v: mx };
  }

  function isGreen(hsv) {
    return hsv.s >= TH.greenSatMin && hsv.h >= TH.greenHueMin && hsv.h <= TH.greenHueMax;
  }

  /** 出口卡的蓝色面板（左绿右蓝样式） */
  function isBlue(hsv) {
    return hsv.s >= TH.blueSatMin && hsv.v >= TH.blueVMin
      && hsv.h >= TH.blueHueMin && hsv.h <= TH.blueHueMax;
  }

  /* ---------- 圆角边框检测 ----------
     沿四条边扫描"边框色"（与邻近内部有明显差异的连续直线），
     并检查四角是否**没有**边框色（圆角特征）。 */
  function detectBorder(px, w, h) {
    /* 取每条边的中段作为候选边框色（避开圆角） */
    function sampleEdgeColor(getter, n) {
      var acc = [0, 0, 0], cnt = 0;
      for (var i = Math.floor(n * 0.25); i < Math.floor(n * 0.75); i++) {
        var c = getter(i);
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
        cnt += 1;
      }
      if (!cnt) return null;
      return [acc[0] / cnt, acc[1] / cnt, acc[2] / cnt];
    }
    function pix(x, y) {
      var o = (y * w + x) * 4;
      return [px[o], px[o + 1], px[o + 2]];
    }
    /* 卡片边框**不一定贴在最外沿**（ROI 与卡片边框不要求零误差）。
       在边界带内（内缩 up to BAND）找出"最明显的边"作为该边的边框色：
       取该带内与内部背景差异最大的那一行/列。 */
    var BAND = Math.max(2, Math.min(4, Math.round(Math.min(w, h) * 0.06)));
    function bestRow(fromBottom) {
      var best = null, bestDiff = -1;
      for (var off = 0; off <= BAND; off++) {
        var y = fromBottom ? (h - 1 - off) : off;
        var row = sampleEdgeColor(function (i) { return pix(i, y); }, w);
        if (!row) continue;
        /* 与"更内侧一行"的差异作为该行是否为边框的判据 */
        var innerY = fromBottom ? Math.max(0, y - 1) : Math.min(h - 1, y + 1);
        var inner = sampleEdgeColor(function (i) { return pix(i, innerY); }, w);
        var diff = inner
          ? Math.sqrt((row[0] - inner[0]) ** 2 + (row[1] - inner[1]) ** 2 + (row[2] - inner[2]) ** 2)
          : 0;
        if (diff > bestDiff) { bestDiff = diff; best = row; }
      }
      return best;
    }
    function bestCol(fromRight) {
      var best = null, bestDiff = -1;
      for (var off = 0; off <= BAND; off++) {
        var x = fromRight ? (w - 1 - off) : off;
        var col = sampleEdgeColor(function (i) { return pix(x, i); }, h);
        if (!col) continue;
        var innerX = fromRight ? Math.max(0, x - 1) : Math.min(w - 1, x + 1);
        var inner = sampleEdgeColor(function (i) { return pix(innerX, i); }, h);
        var diff = inner
          ? Math.sqrt((col[0] - inner[0]) ** 2 + (col[1] - inner[1]) ** 2 + (col[2] - inner[2]) ** 2)
          : 0;
        if (diff > bestDiff) { bestDiff = diff; best = col; }
      }
      return best;
    }
    var top = bestRow(false);
    var bot = bestRow(true);
    var lef = bestCol(false);
    var rig = bestCol(true);

    /* 边框色应当**四边接近**（同一张卡片的外框） */
    function close(a, b, tol) {
      if (!a || !b) return false;
      var d = Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
      return d <= tol;
    }
    var consistent = close(top, bot, 48) && close(lef, rig, 48) && close(top, lef, 48);

    /* 边框像素质心亮度：卡片外框通常浅色或深色，但必须**不同于**卡片内背景 */
    var frame = top || [0, 0, 0];
    var frameHsv = rgb2hsv(frame[0], frame[1], frame[2]);

    /* 圆角：比较「角邻域」与「边中段」的边框覆盖率。
       圆角处边框沿弧线走，角块内的覆盖率明显**低于**边的中段；
       直角卡片则角上也有满覆盖率。
       用覆盖率比较而不是单像素判断（避免采样点偏差导致误判）。 */
    var R = Math.max(2, Math.round(Math.min(w, h) * 0.08));
    function nearFrame(c) {
      var d = Math.sqrt((c[0] - frame[0]) ** 2 + (c[1] - frame[1]) ** 2
        + (c[2] - frame[2]) ** 2);
      return d <= 40;
    }
    function cornerCoverage(cx, cy) {
      var hit = 0, tot = 0;
      for (var dy = 0; dy <= R; dy++) {
        for (var dx = 0; dx <= R; dx++) {
          var x = Math.min(w - 1, Math.max(0, cx === 0 ? dx : w - 1 - dx));
          var y = Math.min(h - 1, Math.max(0, cy === 0 ? dy : h - 1 - dy));
          tot += 1;
          if (nearFrame(pix(x, y))) hit += 1;
        }
      }
      return tot ? hit / tot : 0;
    }
    function edgeCoverage() {
      /* 四条边中段：在边界带内取**最好**的那一行/列，
         不假定边框恰好在最外沿。 */
      var hit = 0, tot = 0;
      for (var off = 0; off <= BAND; off++) {
        var bh = 0, bt = 0;
        for (var x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x++) {
          bt += 2;
          if (nearFrame(pix(x, off))) bh += 1;
          if (nearFrame(pix(x, h - 1 - off))) bh += 1;
        }
        for (var y = Math.floor(h * 0.3); y < Math.floor(h * 0.7); y++) {
          bt += 2;
          if (nearFrame(pix(off, y))) bh += 1;
          if (nearFrame(pix(w - 1 - off, y))) bh += 1;
        }
        if (bt > 0) {
          var cov = bh / bt;
          if (cov > hit / (tot || 1)) { hit = bh; tot = bt; }
        }
      }
      return tot ? hit / tot : 0;
    }
    var edgeCov = edgeCoverage();
    var cornerCovs = [
      cornerCoverage(0, 0), cornerCoverage(1, 0),
      cornerCoverage(0, 1), cornerCoverage(1, 1),
    ];
    var maxCorner = Math.max.apply(null, cornerCovs);
    /* 圆角特征：边上有边框，但至少一角覆盖率明显偏低 */
    var rounded = consistent && edgeCov >= TH.edgeRunMin
      && (maxCorner <= edgeCov * 0.85 || maxCorner < 0.55);
    var cornerFrameCount = cornerCovs.filter(function (c) { return c >= 0.6; }).length;

    return {
      consistent: consistent,
      rounded: rounded,
      cornerFrameCount: cornerFrameCount,
      frameV: frameHsv.v,
      frameS: frameHsv.s,
    };
  }

  /* ---------- 上部离散图标块 ---------- */
  function countIconClusters(px, w, h) {
    var upperEnd = Math.max(2, Math.floor(h / 3));
    var mask = new Uint8Array(w * h);
    for (var y = 0; y < upperEnd; y++) {
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4;
        var hsv = rgb2hsv(px[o], px[o + 1], px[o + 2]);
        if (hsv.v >= 140 && hsv.s < 200) mask[y * w + x] = 1;
      }
    }
    /* 连通块计数：只算"小而不粘连"的块 */
    var seen = new Uint8Array(w * h);
    var clusters = 0, areaSum = 0;
    for (var i = 0; i < w * h; i++) {
      if (!mask[i] || seen[i]) continue;
      var st = [i]; seen[i] = 1; var area = 0;
      while (st.length) {
        var p = st.pop(); area += 1;
        var pxx = p % w, pyy = (p - pxx) / w;
        var nb = [[pxx + 1, pyy], [pxx - 1, pyy], [pxx, pyy + 1], [pxx, pyy - 1]];
        for (var k = 0; k < nb.length; k++) {
          var nx = nb[k][0], ny = nb[k][1];
          if (nx < 0 || ny < 0 || nx >= w || ny >= upperEnd) continue;
          var ni = ny * w + nx;
          if (!mask[ni] || seen[ni]) continue;
          seen[ni] = 1; st.push(ni);
        }
      }
      if (area >= 4) { clusters += 1; areaSum += area; }
    }
    return { clusters: clusters, area: areaSum };
  }

  /* ---------- 下部横向笔画 ---------- */
  function lowerStrokeRatio(px, w, h) {
    var start = Math.floor((h * 2) / 3);
    var light = 0, tot = 0;
    for (var y = start; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4;
        var hsv = rgb2hsv(px[o], px[o + 1], px[o + 2]);
        tot += 1;
        if (hsv.v >= 150) light += 1;
      }
    }
    return tot ? light / tot : 0;
  }

  /**
   * 估计并裁掉无效边框（letterbox）：黑边 / 全透明边 / 与四边一致的纯色边。
   * 只从四条边向内裁，不裁中间；裁得过多说明原图本就空白 -> no-content。
   */
  function trimContent(rgba, w, h) {
    if (!rgba || rgba.length !== w * h * 4 || w <= 0 || h <= 0) {
      return { ok: false, reason: 'bad-input' };
    }
    function rowInfo(y) {
      var az = 0, dk = 0, n = 0;
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4; n += 1;
        if (rgba[o + 3] < 8) { az += 1; continue; }
        if ((rgba[o] + rgba[o + 1] + rgba[o + 2]) / 3 < 24) dk += 1;
      }
      return { az: az / n, dk: dk / n };
    }
    function colInfo(x) {
      var az = 0, dk = 0, n = 0;
      for (var y = 0; y < h; y++) {
        var o = (y * w + x) * 4; n += 1;
        if (rgba[o + 3] < 8) { az += 1; continue; }
        if ((rgba[o] + rgba[o + 1] + rgba[o + 2]) / 3 < 24) dk += 1;
      }
      return { az: az / n, dk: dk / n };
    }
    function blank(i) { return (i.az >= 0.85 || i.dk >= 0.85); }

    var top = 0;
    while (top < h - 1 && blank(rowInfo(top))) top += 1;
    var bottom = h - 1;
    while (bottom > top && blank(rowInfo(bottom))) bottom -= 1;
    var left = 0;
    while (left < w - 1 && blank(colInfo(left))) left += 1;
    var right = w - 1;
    while (right > left && blank(colInfo(right))) right -= 1;

    var cw = right - left + 1, chh = bottom - top + 1;
    if (cw < 8 || chh < 8) {
      return { ok: false, reason: 'no-content', x: 0, y: 0, w: w, h: h };
    }
    return { ok: true, x: left, y: top, w: cw, h: chh,
      blankTop: top, blankBottom: h - 1 - bottom,
      blankLeft: left, blankRight: w - 1 - right };
  }

  function crop(rgba, w, h, r) {
    var out = new Uint8ClampedArray(r.w * r.h * 4);
    for (var y = 0; y < r.h; y++) {
      for (var x = 0; x < r.w; x++) {
        var so = ((r.y + y) * w + (r.x + x)) * 4;
        var doff = (y * r.w + x) * 4;
        out[doff] = rgba[so]; out[doff + 1] = rgba[so + 1];
        out[doff + 2] = rgba[so + 2]; out[doff + 3] = rgba[so + 3];
      }
    }
    return out;
  }

  function detect(rgba, w, h) {
    if (!rgba || typeof rgba.length !== 'number') {
      return { ok: false, reason: 'bad-rgba', score: 0, evidence: {}, hint: 'none' };
    }
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
      return { ok: false, reason: 'bad-size', score: 0, evidence: {}, hint: 'none' };
    }
    if (rgba.length !== w * h * 4) {
      return { ok: false, reason: 'size-mismatch', score: 0, evidence: {}, hint: 'none' };
    }

    /* **先在有效内容区上分析**：去掉 contain-fit / clearRect 产生的
       黑色或透明 letterbox。不靠降低阈值迁就黑边（那会把负例放进来）。 */
    var trimInfo = trimContent(rgba, w, h);
    if (!trimInfo.ok) {
      return { ok: true, score: 0,
        evidence: { trim: trimInfo },
        hint: 'none', reason: trimInfo.reason || 'no-content' };
    }
    var trimmed = (trimInfo.x !== 0 || trimInfo.y !== 0
      || trimInfo.w !== w || trimInfo.h !== h);
    if (trimmed) {
      rgba = crop(rgba, w, h, trimInfo);
      w = trimInfo.w;
      h = trimInfo.h;
    }

    var total = w * h;
    var greenL = 0, greenR = 0, sumV = 0, nonzero = 0, mid = Math.floor(w / 2);
    /* 左右绿面板的**代表亮度/色调**：真实卡左右两块明显不同（左亮右深） */
    var gLvSum = 0, gRhSum = 0, gRvSum = 0, gLhSum = 0;
    /* 右侧蓝色面板（左绿右蓝出口卡） */
    var blueR = 0, blueL = 0, bRvSum = 0, bRhSum = 0;

    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4;
        if (rgba[o + 3] < 8) continue;
        var hsv = rgb2hsv(rgba[o], rgba[o + 1], rgba[o + 2]);
        sumV += hsv.v;
        if (hsv.v > 8) nonzero += 1;
        if (isGreen(hsv)) {
          if (x < mid) { greenL += 1; gLvSum += hsv.v; gLhSum += hsv.h; }
          else { greenR += 1; gRvSum += hsv.v; gRhSum += hsv.h; }
        } else if (isBlue(hsv)) {
          /* 出口卡右蓝：只统计右侧，左蓝不计（避免整幅蓝图通过） */
          if (x >= mid) { blueR += 1; bRvSum += hsv.v; bRhSum += hsv.h; }
          else { blueL += 1; }
        }
      }
    }

    var gLv = greenL ? gLvSum / greenL : 0;
    var gRv = greenR ? gRvSum / greenR : 0;
    var gLh = greenL ? gLhSum / greenL : 0;
    var gRh = greenR ? gRhSum / greenR : 0;
    /* 右侧面板代表值：绿或蓝（取占比更大者） */
    var bRv = blueR ? bRvSum / blueR : 0;
    var bRh = blueR ? bRhSum / blueR : 0;
    var rightIsBlue = blueR > greenR;
    var rPv = rightIsBlue ? bRv : gRv;
    var rPh = rightIsBlue ? bRh : gRh;
    /* 左右面板差异：亮度差 + 色调差（真实卡两块明显不同） */
    var panelVDiff = Math.abs(gLv - rPv);
    var panelHDiff = Math.abs(gLh - rPh);

    var ev = {
      trim: trimInfo,
      greenL: greenL / total,
      greenR: greenR / total,
      meanV: Math.round(sumV / total),
      nonzero: nonzero / total,
      gLv: Math.round(gLv), gRv: Math.round(gRv),
      panelVDiff: Math.round(panelVDiff),
      panelHDiff: Math.round(panelHDiff),
      blueR: blueR / total,
      blueL: blueL / total,
      rightPanel: rightIsBlue ? 'blue' : 'green',
    };

    /* 空图 / 黑图：直接 none */
    if (ev.nonzero < 0.05 || ev.meanV < 6) {
      return { ok: true, score: 0, evidence: ev, hint: 'none', reason: 'blank' };
    }

    var border = detectBorder(rgba, w, h);
    var icons = countIconClusters(rgba, w, h);
    var distRatio = lowerStrokeRatio(rgba, w, h);
    ev.borderConsistent = border.consistent;
    ev.borderRounded = border.rounded;
    ev.cornerFrameCount = border.cornerFrameCount;
    ev.iconClusters = icons.clusters;
    ev.dist = Math.round(distRatio * 1000) / 1000;

    /* ---------- 硬门槛：缺一即不是 card（不可被加权补偿） ---------- */
    /* 左：必须是绿色设施侧；右：绿色或蓝色出口侧均可 */
    var hasLeftPanel = ev.greenL >= TH.sideRatioMin;
    var rightRatio = Math.max(ev.greenR, ev.blueR);
    var hasRightPanel = rightRatio >= TH.sideRatioMin;
    var hasBothSides = hasLeftPanel && hasRightPanel;
    var balance = (ev.greenL > 0 && rightRatio > 0)
      ? Math.min(ev.greenL, rightRatio) / Math.max(ev.greenL, rightRatio) : 0;
    var balanced = balance >= TH.balanceMin;

    /* 卡片形态：圆角边框（首选）或 图标+下方排布（备用） */
    var hasRoundedBorder = border.rounded === true;
    var hasLayout = (icons.clusters >= TH.iconClustersMin) && (distRatio >= TH.distRunMin);
    var hasForm = hasRoundedBorder || hasLayout;

    /* 左右绿面板必须**可区分**（亮度差或色调差足够）：
       均匀绿底 + 白块（普通绿路牌/绿地图标签）不能被判成卡片。
       只用占比与差异，不调总 score 阈值来掩盖。 */
    var hasPanelDelta = (panelVDiff >= TH.panelVDiffMin)
      || (panelHDiff >= TH.panelHDiffMin);

    var gateGreen = hasBothSides && balanced && hasPanelDelta;
    var gateForm = hasForm;

    if (!gateGreen) {
      /* 绿色面板是**必要**证据：白图/纯亮图/绿地图单侧都不行 */
      return {
        ok: true, score: 0, evidence: ev,
        hint: 'none',
        reason: !hasLeftPanel ? 'no-left-green-panel'
          : (!hasRightPanel ? 'no-right-panel'
            : (!balanced ? 'panels-unbalanced' : 'panels-indistinct')),
      };
    }
    if (!gateForm) {
      return {
        ok: true, score: 0, evidence: ev,
        hint: 'uncertain',
        reason: 'no-card-layout',
        gates: { green: true, form: false },
      };
    }

    /* ---------- 通过硬门槛后再打分（区分 card / uncertain） ---------- */
    var sGreen = Math.min(1, Math.min(ev.greenL, Math.max(ev.greenR, ev.blueR))
      / (TH.sideRatioMin * 2));
    var sBorder = hasRoundedBorder ? 1 : 0;
    var sIcon = Math.min(1, icons.clusters / (TH.iconClustersMin * 2));
    var sDist = Math.min(1, distRatio / (TH.distRunMin * 2));
    var score = 0.34 * sGreen + 0.28 * sBorder + 0.19 * sIcon + 0.19 * sDist;

    var hint = score >= TH.cardScoreMin ? 'card'
      : (score >= TH.uncertainLow ? 'uncertain' : 'none');

    return {
      ok: true,
      score: Math.round(score * 1000) / 1000,
      evidence: ev,
      hint: hint,
      gates: { green: true, form: true, rounded: hasRoundedBorder, layout: hasLayout },
    };
  }

  return { detect: detect, trimContent: trimContent, crop: crop,
    THRESHOLDS: TH, _rgb2hsv: rgb2hsv };
}));
