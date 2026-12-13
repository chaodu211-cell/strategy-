// 回测工作线程：收 {i, cfg, engine, inputs}，回 {i, s}（全样本与两半的指标）。
import {parentPort, workerData} from 'node:worker_threads';
import {loadEngine, run, summary} from './lib.mjs';
parentPort.on('message', ({i, cfg, engine, inputs}) => {
  try { parentPort.postMessage({i, s: summary(run(loadEngine(engine), cfg, {}, inputs), workerData.split)}); }
  catch (e) { parentPort.postMessage({i, error: e.message}); }
});
