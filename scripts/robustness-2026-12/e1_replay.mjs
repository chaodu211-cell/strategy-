// E1：把每个登记过的版本放到今天的面板上回放，输出 2026-10-20 以后的逐日净值和目标。
import {writeFile} from 'node:fs/promises';
import {WORK, inputs, loadEngine, state} from './site.mjs';

const C = loadEngine();
const out = {};
for (const s of state.strategies.filter(x => x.id.startsWith('custom'))) {
  try {
    const cfg = s.configSnapshot?.custom ?? s.configSnapshot;
    const src = inputs(C, cfg);
    const run = C.run(src, {...cfg, end: src.meta.end});
    const history = run.history
      .filter(h => h.date >= '2026-10-20')
      .map(({date, nav, weights, state}) => ({date, nav, weights, state}));
    out[s.id] = {history, metrics: run.metrics, start: cfg.start};
    console.log(s.id, run.metrics, history.at(-1));
  } catch (e) {
    out[s.id] = {err: String(e).slice(0, 300)};
    console.log(s.id, out[s.id].err);
  }
}
await writeFile(`${WORK}/e1_replay.json`, JSON.stringify(out));
