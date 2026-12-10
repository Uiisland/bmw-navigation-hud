'use strict';

const duration = 60000;
const elapsedMs = start => {
  const time = process.hrtime(start);
  return time[0] * 1000 + time[1] / 1e6;
};
const round = value => Math.round(value * 100) / 100;

function summary(values) {
  if (!values.length) return {samples:0, medianMs:null, p95Ms:null};
  const sorted = values.slice().sort((a,b) => a-b);
  const middle = Math.floor(sorted.length/2);
  return {samples:sorted.length,
    medianMs:round(sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2),
    p95Ms:round(sorted[Math.ceil(sorted.length*.95)-1])};
}

function createHudPerformance(sourceCounters) {
  let active, deadline, memoryTimer;
  const results = {};

  function sampleMemory() {
    active.peakRss = Math.max(active.peakRss, process.memoryUsage().rss);
  }

  function stop(reason) {
    if (!active) return;
    clearTimeout(deadline);
    clearInterval(memoryTimer);
    sampleMemory();
    const test = active;
    active = null;
    const cpu = process.cpuUsage(test.cpu);
    const ms = elapsedMs(test.clock);
    const end = sourceCounters();
    const sameDecoder = test.source.decoderPid && end.decoderPid === test.source.decoderPid;
    const delta = key => Number.isFinite(end[key]) && Number.isFinite(test.source[key]) &&
      end[key] >= test.source[key] ? end[key]-test.source[key] : null;
    results[test.mode] = {
      reason, startedAt:new Date(test.startedAt).toISOString(), durationMs:round(ms), roi:test.roi,
      source:{width:544,height:240}, hud:{width:800,height:480},
      counts:Object.assign({},test.counts,{delivered:delta('delivered'),
        rtpPackets:sameDecoder ? delta('rtpPackets') : null,
        decoded:sameDecoder ? delta('decoded') : null}),
      timing:Object.keys(test.timing).reduce((out,key) => {
        out[key]=summary(test.timing[key]);
        return out;
      },{}),
      daemon:{cpuPercent:round((cpu.user+cpu.system)/(Math.max(ms,1)*10)),
        startRssBytes:test.rss, peakSampledRssBytes:test.peakRss}
    };
  }

  return {
    start(mode, roi) {
      if (active) throw Error('已有一轮测试正在进行');
      const other = results[mode==='raw' ? 'formatted' : 'raw'];
      if (other && JSON.stringify(other.roi)!==JSON.stringify(roi)) {
        throw Error('两轮测试须使用同一放大图选区，请重置报告后再开始');
      }
      const source = sourceCounters();
      const rss = process.memoryUsage().rss;
      active = {mode, roi:Object.assign({},roi), source, rss, peakRss:rss, clock:process.hrtime(),
        startedAt:Date.now(), cpu:process.cpuUsage(), lastFrame:null,
        counts:{polls:0, missingPolls:0, expiredPolls:0, repeatedPolls:0,
          processedFrames:0, queuedFrames:0, submittedFrames:0, submitFailures:0, frameErrors:0},
        timing:{crop:[], format:[], compose:[], submit:[], queueToSubmit:[], sourceToSubmit:[]}};
      memoryTimer = setInterval(sampleMemory,1000);
      deadline = setTimeout(() => stop('completed'),duration);
    },
    stop,
    reset() { stop('reset'); delete results.raw; delete results.formatted; },
    current:() => active,
    submitted(test, queued, sourceAt, composeMs, submitMs, accepted) {
      if (active!==test) return;
      test.timing.compose.push(composeMs);
      test.timing.submit.push(submitMs);
      if (accepted) {
        test.counts.submittedFrames++;
        test.timing.queueToSubmit.push(elapsedMs(queued));
        test.timing.sourceToSubmit.push(elapsedMs(sourceAt));
      } else test.counts.submitFailures++;
    },
    report:() => ({schema:1, windowMs:duration, results,
      active:active ? {mode:active.mode, remainingMs:Math.max(0,duration-elapsedMs(active.clock)),
        counts:active.counts} : null})
  };
}

module.exports = {createHudPerformance, elapsedMs};
