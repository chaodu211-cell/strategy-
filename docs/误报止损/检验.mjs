// 误报止损：红点 / 空心红点 / 宽度背离误报时少空仓的三种办法（时间止损 T、涨幅证伪 S、逐步回补 G）。
// 只研究：引擎、登记版本、跟踪配置都不改。规则见同目录 预注册.md。
//   node docs/误报止损/检验.mjs
// 需要先有 public/custom-inputs.json（node scripts/build-pages.mjs --restore-only）。
import {readFileSync, writeFileSync} from 'node:fs';
import vm from 'node:vm';
import {frozenInputs, summary} from '../../scripts/robustness/lib.mjs';

const ROOT = new URL('../../', import.meta.url), OUT = new URL('./', import.meta.url);
const json = p => JSON.parse(readFileSync(p, 'utf8'));
const pct = x => (x * 100).toFixed(1) + '%';

// ---------- 引擎副本：cfg.topRelease 打开时，按预警段解除 / 回补顶部预警规则；不设时与线上引擎逐位一致 ----------
function patch(src, from, to) {
  if (src.split(from).length !== 2) throw new Error('引擎文本匹配不上，引擎可能已改写：' + from.slice(0, 60));
  return src.replace(from, () => to);
}
const ORIGINAL = readFileSync(new URL('public/custom-backtest.js', ROOT), 'utf8');
let src = ORIGINAL;
src = patch(src, `  function resolveTarget(data,cfg,t,last,explain=false){`, `  const TOP_IDS=new Set(['red','red_ad','breadth']);
  // 预警段：至少一条顶部预警规则按原窗口生效的连续信号日。段首收盘 P 取 data.qqqClose（QQQ 复权）。
  // time：段龄 >= N 且收盘 >= P 解除；strength：收盘 >= P*(1+x) 解除；解除当天起冷却 C 日，期间亮灯不理会。
  // gradual：段龄 > A 且收盘 >= P 时改为「常态 × m」（优先级 partialPriority），不冷却。skip 里的日期范围内开始的段不动。
  // single（事后探索）：段内只亮过一天时，只清仓 W 日；段内（按原窗口）再亮一天，就恢复原窗口。
  function topReleaseStep(data,cfg,t,last){
    const tr=cfg.topRelease;
    if(!tr)return null;
    const st=last.topRel??={s:-1,P:0,coolEnd:-1};
    const out={suppress:false,partial:null,partialPriority:tr.partialPriority??70,coolEnd:st.coolEnd};
    if(t<=st.coolEnd){out.suppress=true;return out;}
    const raw=RULES.some((r,i)=>TOP_IDS.has(r.id)&&cfg.rules[i].action!=='ignore'&&t-last[i]<cfg.rules[i].days&&last[i]>st.coolEnd);
    if(!raw){st.s=-1;return out;}
    const c=data.qqqClose[t];
    if(st.s<0){st.s=t;st.P=c;st.lit=0;}
    if(RULES.some((r,i)=>TOP_IDS.has(r.id)&&cfg.rules[i].action!=='ignore'&&last[i]===t))st.lit++;
    const age=t-st.s+1,sd=data.dates[st.s];
    if((tr.skip??[]).some(([a,b])=>sd>=a&&sd<=b))return out;
    const release=tr.mode==='time'?age>=tr.N&&c>=st.P:tr.mode==='strength'?c>=st.P*(1+tr.x):false;
    if(release){
      st.coolEnd=t+tr.C-1;st.s=-1;
      data.topReleaseLog.push({date:data.dates[t],episodeStart:sd,age});
      out.suppress=true;out.coolEnd=st.coolEnd;return out;
    }
    if(tr.mode==='gradual'&&age>tr.A&&c>=st.P){out.partial=tr.m;data.topPartialLog.push({date:data.dates[t],episodeStart:sd});}
    if(tr.mode==='single'&&st.lit<=1&&age>tr.W){out.suppress=true;data.topPartialLog.push({date:data.dates[t],episodeStart:sd});}
    return out;
  }
  function resolveTarget(data,cfg,t,last,explain=false){`);
src = patch(src, `    let active=RULES.map((r,i)=>{`, `    const topRel=topReleaseStep(data,cfg,t,last);
    let active=RULES.map((r,i)=>{`);
src = patch(src, `      const index=r===TRIANGLE?2.5:r===GFSI?2.6:i;
      return {...rule,label:r.label,index,sourceIndex:last[i],state:!!r.state,active:enabled};`,
`      const index=r===TRIANGLE?2.5:r===GFSI?2.6:i;
      if(topRel&&TOP_IDS.has(r.id)){
        enabled=!topRel.suppress&&enabled&&last[i]>topRel.coolEnd;
        if(enabled&&topRel.partial!==null&&rule.action!=='ignore')return {...rule,action:'scale',value:topRel.partial,priority:topRel.partialPriority,label:r.label,index,sourceIndex:last[i],state:false,active:true};
      }
      return {...rule,label:r.label,index,sourceIndex:last[i],state:!!r.state,active:enabled};`);
function engine(source) {
  const ctx = {console, Date, Math, JSON, Number, Object, Array, Set, Map, WeakMap, Float64Array, Int8Array, Error, String, Boolean, isFinite, RegExp, Infinity, NaN, Symbol};
  ctx.globalThis = ctx; vm.createContext(ctx); vm.runInContext(source, ctx);
  return ctx.CustomBacktest;
}
const C = engine(src), C0 = engine(ORIGINAL);

// ---------- 输入 ----------
const I = frozenInputs();
const live = json(new URL('public/daily-live.json', ROOT));
const breadth = json(new URL('public/breadth-signals.json', ROOT));
const reg = id => json(new URL(`tracking/registrations/${id}.json`, ROOT)).configSnapshot;
const EXETER = reg('custom-exeter-15c'), CHAO = reg('custom-chao-1-combined');
let EXT = null;  // 续算：daily-live.json 的 customHistory（2026-10-23 起）
const dataFor = (cfg, eng) => eng.extendInputs(I.panel, EXT, I.rates, EXT ? live.vixTermRelease : I.vix, cfg, I.gfsi, I.bb, I.rz, breadth);
function qqqClose(D) {
  const qi = D.symbols.findIndex(x => x.symbol === 'QQQ'), c = new Float64Array(D.dates.length);
  c[0] = 1; for (let t = 1; t < c.length; t++) c[t] = c[t - 1] * (1 + D.returns[t][qi]);
  return c;
}
function run(cfg, eng = C) {
  const data = dataFor(cfg, eng);
  Object.assign(data, {qqqClose: qqqClose(data), topReleaseLog: [], topPartialLog: []});
  const res = eng.run(data, {...cfg, end: EXT ? data.meta.end : cfg.end ?? data.meta.end});
  return Object.assign(res, {releases: data.topReleaseLog, partials: data.topPartialLog, data});
}
const T = (N = 63, Cd = 63) => ({mode: 'time', N, C: Cd});
const S = (x = 0.05, Cd = 63) => ({mode: 'strength', x, C: Cd});
const G = (A = 30, m = 0.5) => ({mode: 'gradual', A, m, partialPriority: 70});
const withTR = (cfg, tr) => ({...structuredClone(cfg), topRelease: tr});
const setRule = (cfg, id, p) => { const c = structuredClone(cfg), r = c.rules.find(x => x.id === id); if (r) Object.assign(r, p); else c.rules.push({id, ...p}); return c; };
const noRed = c => setRule(setRule(c, 'red', {action: 'ignore'}), 'red_ad', {action: 'ignore'});
const MAIN = [['T 时间止损（N 63，C 63）', T()], ['S 涨幅证伪（x 5%，C 63）', S()], ['G 逐步回补（A 30，m 0.5）', G()]];
const SINGLE = (W = 10) => ({mode: 'single', W});

// ---------- 0. 校验：不设 topRelease、或设了但永不解除时，与线上引擎逐位一致 ----------
{
  const same = (a, b) => { const pa = Object.values(a.details.points), pb = Object.values(b.details.points); return pa.length === pb.length && pa.every((p, k) => p.nav === pb[k].nav && p.winningRule === pb[k].winningRule); };
  for (const cfg of [EXETER, CHAO]) {
    const ref = run(cfg, C0);
    if (!same(run(cfg), ref)) throw new Error('补丁引擎（未设 topRelease）与线上引擎不一致：' + cfg.name);
    if (!same(run(withTR(cfg, T(1e9))), ref)) throw new Error('topRelease 永不解除时与线上引擎不一致：' + cfg.name);
    if (!same(run(withTR(cfg, G(1e9))), ref)) throw new Error('逐步回补永不触发时与线上引擎不一致：' + cfg.name);
  }
}

const rows = [['节', '方案', '解除或回补次数', '区间末日', '全样本年化', '全样本回撤', '全样本夏普', '前半年化', '前半回撤', '前半夏普', '后半年化', '后半回撤', '后半夏普']];
const log = [];
function record(section, name, res) {
  const s = summary(res, '2016-10-21'), f = x => [pct(x.cagr), pct(x.mdd), x.sharpe.toFixed(3)];
  const n = res.releases.length || new Set(res.partials.map(p => p.episodeStart)).size || '';
  rows.push([section, name, n, res.range.end, ...f(s.full), ...f(s.A), ...f(s.B)]);
  log.push(`${section} | ${name.padEnd(30)} | 全 ${f(s.full).join(' / ')} | 前 ${f(s.A).join(' / ')} | 后 ${f(s.B).join(' / ')}${n !== '' ? ` | ${res.releases.length ? '解除' : '动过的段'} ${n}` : ''}`);
  return s;
}

// ---------- 1. 对照 ----------
const base = run(EXETER);
record('1 对照', '现状 Exeter 15c', base);
record('1 对照', '两种红点都不响应', run(noRed(EXETER)));

// ---------- 2. 登记的三种机制 ----------
const main = MAIN.map(([name, tr]) => { const res = run(withTR(EXETER, tr)); record('2 登记', name, res); return [name, tr, res]; });

// ---------- 3. 邻域 ----------
for (const N of [42, 63, 84]) for (const Cd of [42, 63, 84]) record('3 邻域', `T N ${N}，C ${Cd}`, run(withTR(EXETER, T(N, Cd))));
for (const x of [0.03, 0.05, 0.08]) for (const Cd of [42, 63, 84]) record('3 邻域', `S x ${x * 100}%，C ${Cd}`, run(withTR(EXETER, S(x, Cd))));
for (const A of [21, 30, 42]) for (const m of [0.3, 0.5, 0.7]) record('3 邻域', `G A ${A}，m ${m}`, run(withTR(EXETER, G(A, m))));

// ---------- 现状的预警段（只用信号与原窗口算，和引擎里的段同一口径）----------
const D = base.data, close = D.qqqClose, idx = new Map(D.dates.map((d, i) => [d, i]));
function episodes(cfg) {
  const rules = cfg.rules.filter(r => ['red', 'red_ad', 'breadth'].includes(r.id) && r.action !== 'ignore');
  const lit = r => r.id === 'breadth' ? (t => Object.hasOwn(breadth.events, D.dates[t])) : (t => !!(D.signals[t] & (r.id === 'red' ? 1 : 2)));
  const last = rules.map(() => -1e9), out = [];
  for (let t = 0; t < D.dates.length; t++) {
    rules.forEach((r, k) => { if (lit(r)(t)) last[k] = t; });
    const on = rules.some((r, k) => t - last[k] < r.days);
    if (on && out.at(-1)?.open) out.at(-1).end = t;
    else if (on) out.push({start: t, end: t, open: true});
    else if (out.at(-1)) out.at(-1).open = false;
  }
  return out.filter(e => D.dates[e.end] >= EXETER.start);
}
const EPIS = episodes(EXETER);
const segOf = d => EPIS.find(e => d >= D.dates[e.start] && d <= D.dates[e.end]);

// ---------- 4. 逐段剔除：机制动过的每一段，单独禁止它再跑一次 ----------
for (const [name, tr, res] of main) {
  const touched = [...new Set([...res.releases, ...res.partials].map(x => segOf(x.episodeStart)).filter(Boolean))];
  for (const e of touched) record('4 逐段剔除', `${name.split('（')[0]}，剔除 ${D.dates[e.start]} 段`, run(withTR(EXETER, {...tr, skip: [[D.dates[e.start], D.dates[e.end]]]})));
}

// ---------- 预警段逐段：现状、无红点、三种机制在每段（含段后 20 日）的净值变化 ----------
const none = run(noRed(EXETER));
const navAt = (res, t) => res.details.points[D.dates[t]]?.nav;
const pointDates = Object.keys(base.details.points);
function window(e) {
  // 段首信号日的前一个点到段末信号日后第 20 个点（交易在次日收盘执行，与上一轮 红点段.csv 同口径）
  const i0 = pointDates.findIndex(d => base.details.points[d].signalDate >= D.dates[e.start]) - 1;
  const i1 = Math.min(pointDates.length - 1, pointDates.findLastIndex(d => base.details.points[d].signalDate <= D.dates[e.end]) + 20);
  return [pointDates[Math.max(0, i0)], pointDates[i1]];
}
const epRows = [['段首信号日', '段末信号日', '天数', '实心亮灯日', '空心亮灯日', '段首→段内最高收盘', '最高收盘日', '段内最高→段末后20日最低', '现状', '无红点', '现状比无红点',
  ...MAIN.flatMap(([name]) => [`${name.split('（')[0]}`, `${name.split(' ')[0]} 动作`]), '单次亮灯只清仓 10 日（事后）', '单次 动作']];
const single10 = run(withTR(EXETER, SINGLE(10)));
for (const e of EPIS) {
  const [a, b] = window(e), g = res => res.details.points[b].nav / res.details.points[a].nav;
  let hi = e.start; for (let t = e.start; t <= e.end; t++) if (close[t] > close[hi]) hi = t;
  let lo = hi; for (let t = hi; t <= Math.min(D.dates.length - 1, e.end + 20); t++) if (close[t] < close[lo]) lo = t;
  const nLit = bit => { let n = 0; for (let t = e.start; t <= e.end; t++) if (D.signals[t] & bit) n++; return n; };
  const act = res => {
    const rel = res.releases.filter(x => segOf(x.episodeStart) === e).map(x => `${x.date} 解除（第 ${x.age} 天，纳指 ${pct(close[idx.get(x.date)] / close[idx.get(x.episodeStart)] - 1)}）`);
    const par = res.partials.filter(x => segOf(x.episodeStart) === e);
    return rel.length ? rel.join('；') : par.length ? `${res === single10 ? '少清仓' : '回补'} ${par.length} 天（${par[0].date} 起）` : '—';
  };
  epRows.push([D.dates[e.start], D.dates[e.end], e.end - e.start + 1, nLit(1), nLit(2), pct(close[hi] / close[e.start] - 1), D.dates[hi], pct(close[lo] / close[hi] - 1),
    pct(g(base) - 1), pct(g(none) - 1), pct(g(base) / g(none) - 1), ...[...main.map(([, , res]) => res), single10].flatMap(res => [pct(g(res) / g(base) - 1), act(res)])]);
}

// ---------- 5. 续算 ----------
EXT = live.customHistory;
record('5 含续算', '现状 Exeter 15c', run(EXETER));
for (const [name, tr] of MAIN) record('5 含续算', name, run(withTR(EXETER, tr)));
EXT = null;

// ---------- 6. Chao#1 ----------
record('6 Chao#1', '现状', run(CHAO));
for (const [name, tr] of MAIN) record('6 Chao#1', name, run(withTR(CHAO, tr)));

// ---------- 7. 次要：宽度背离清仓 30 日也打开 ----------
const WB = setRule(EXETER, 'breadth', {action: 'flat', value: 0, days: 30, priority: 99});
record('7 宽度背离', 'Exeter + 宽度背离清仓 30 日', run(WB));
for (const [name, tr] of MAIN) record('7 宽度背离', `同上 + ${name}`, run(withTR(WB, tr)));

// ---------- 8. 事后探索（看过预警段表之后才想到的，不参与入围判定）----------
for (const W of [5, 10, 15, 20]) record('8 事后探索', `单次亮灯只清仓 ${W} 日`, run(withTR(EXETER, SINGLE(W))));
for (const W of [5, 10, 15, 20]) record('8 事后探索', `单次亮灯只清仓 ${W} 日，剔除 2024-03-08 段`, run(withTR(EXETER, {...SINGLE(W), skip: [['2024-03-08', '2024-04-19']]})));
record('8 事后探索', 'T N 84，C 63，剔除 2016-10-12 段', run(withTR(EXETER, {...T(84, 63), skip: [['2016-10-12', '2017-08-29']]})));
EXT = live.customHistory;
record('8 事后探索', '含续算：单次亮灯只清仓 10 日', run(withTR(EXETER, SINGLE(10))));
EXT = null;
record('8 事后探索', 'Chao#1：单次亮灯只清仓 10 日', run(withTR(CHAO, SINGLE(10))));

const csv = r => r.map(x => /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x).join(',');
writeFileSync(new URL('结果.csv', OUT), rows.map(csv).join('\n') + '\n');
writeFileSync(new URL('预警段.csv', OUT), epRows.map(csv).join('\n') + '\n');
console.log(log.join('\n'));
console.log('\n' + epRows.map(r => r.join(' | ')).join('\n'));
console.log(`\n已写入 docs/误报止损/结果.csv（${rows.length - 1} 行）、预警段.csv（${epRows.length - 1} 段）`);
