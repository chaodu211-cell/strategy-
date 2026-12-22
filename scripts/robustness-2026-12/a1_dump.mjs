// A1：网站引擎复现基准，并把它的输入和逐日目标导出成 src.json / base_out.json，供 Python 端使用。
import {mkdir, writeFile} from 'node:fs/promises';
import {WORK, bb, config, inputs, loadEngine, panel, rz} from './site.mjs';

const C = loadEngine();
const src = inputs(C, config);
const cfg = C.validate({...config, end: src.meta.end}, src);
const run = C.run(src, {...config, end: src.meta.end});
const frozen = C.run(inputs(C, config, false), config);
console.log('全区间', run.range, run.metrics);
console.log('冻结区间', frozen.range, frozen.metrics);

const last = C.RULES.map(() => -1e9);
const targets = src.dates.map((_, t) => {
  const x = C.resolveTarget(src, cfg, t, last);
  const cap = x.cccStressBlueLimit;
  return {
    w: x.weights, exp: x.exposure, win: x.winner, sel: x.selection, state: x.state,
    gate: x.bearGate.multiplier, rz: !!x.bearGate.revZeroOff,
    cap: cap.cap, rel: !!cap.released, app: cap.applied,
  };
});

await mkdir(WORK, {recursive: true});
await writeFile(`${WORK}/src.json`, JSON.stringify({
  symbols: src.symbols, dates: src.dates, returns: src.returns, costs: src.costs, tradable: src.tradable,
  signals: src.signals, readings: src.readings, tdc: src.yellowContext.tdc, dd52: src.yellowContext.qqqDrawdown52,
  dgs30: src.dgs30, vix: src.vixTermRelease, gfsi: src.gfsiSignals, signalThrough: src.signalThrough, meta: src.meta,
  bb: bb.observations, rzWeekly: rz.weekly, rzEvents: rz.events, baseEnd: panel.meta.end, cfg,
}));
await writeFile(`${WORK}/base_out.json`, JSON.stringify({
  targets, history: run.history, metrics: run.metrics, trades: run.details.trades, bench: run.benchmark, audit: run.audit,
}));
