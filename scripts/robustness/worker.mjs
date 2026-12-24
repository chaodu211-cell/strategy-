// 回测工作线程：收 {i, cfg, engine, inputs, scales?, shift?}，回 {i, s, k?}。
//   s：全样本与两半的指标；给 scales 时另回 k：各缩放倍数下的 [年化, 回撤]；给 shift {keys, k} 时先把信号错开。
import {parentPort, workerData} from 'node:worker_threads';
import {loadEngine, run, summary, scaledStats, shiftSignals} from './lib.mjs';
parentPort.on('message', ({i, cfg, engine, inputs, scales, shift}) => {
  try {
    const res = run(loadEngine(engine), cfg, {}, inputs, shift && shiftSignals(shift.keys, shift.k));
    parentPort.postMessage({i, s: summary(res, workerData.split), k: scales && scaledStats(res.history, scales, inputs?.panel)});
  } catch (e) { parentPort.postMessage({i, error: e.message}); }
});
