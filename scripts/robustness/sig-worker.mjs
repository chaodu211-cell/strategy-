// significance.mjs 的工作线程。
//   {type:'returns', cfg, engine}  → 日收益（Float64Array）
//   {type:'delay', cfg, k} 或 {type:'delay', cfg, p, seed}  → 指标；k 固定延迟天数，p 为每天晚一天的概率
import {parentPort} from 'node:worker_threads';
import {loadEngine, loadDelayEngine, run, rng} from './lib.mjs';

parentPort.on('message', job => {
  try {
    if (job.type === 'returns') {
      const H = run(loadEngine(job.engine), job.cfg, {}, job.inputs).history, ret = new Float64Array(H.length - 1);
      for (let t = 1; t < H.length; t++) ret[t - 1] = H[t].nav / H[t - 1].nav - 1;
      parentPort.postMessage({i: job.i, ret}, [ret.buffer]);
    } else if (job.type === 'delay') {
      const E = loadDelayEngine();
      if (job.k) E.setLag(() => job.k);
      else { const u = rng(job.seed), late = []; E.setLag(t => (late[t] ??= u() < job.p ? 2 : 1)); }
      const m = run(E.C, job.cfg, {}, job.inputs).metrics;
      parentPort.postMessage({i: job.i, m: {cagr: m.cagr, mdd: m.mdd, sharpe: m.sharpe, window: [m.drawdown.peakDate, m.drawdown.troughDate]}});
    } else throw new Error(`未知任务 ${job.type}`);
  } catch (e) { parentPort.postMessage({i: job.i, error: e.message}); }
});
