// A2：给一组随机参数（variants.json），改网站引擎的源码常数和配置，算出绩效，供 a2_random.py 与独立引擎对数。
// 每处替换都要求恰好命中指定次数，引擎源码变了会直接报错。
import {readFile, writeFile} from 'node:fs/promises';
import {WORK, config, engineSource, inputs, loadEngine} from './site.mjs';

function replace(source, from, to, times = 1) {
  const found = source.split(from).length - 1;
  if (found !== times) throw new Error(`replace ${from}: found ${found}`);
  return source.split(from).join(to);
}

function patchedEngine(p) {
  const get = (k, d) => p[k] ?? d;
  const round = (list, scale) => JSON.stringify(list.map(x => Math.max(1, Math.round(x * scale))));
  const edits = [];
  const edit = (...a) => edits.push(a);

  edit('bound(c.band,0,.25', 'bound(c.band,0,1');
  edit('bound(c.baseExposure,0,3', 'bound(c.baseExposure,0,10');
  const blue = get('blue_window', 40);
  edit("rule.action==='blue_ladder'?40:rule.days", `rule.action==='blue_ladder'?${blue}:rule.days`, 2);
  edit('Math.max(0,t-39)', `Math.max(0,t-${blue - 1})`);
  const cap = get('cap_win', 10);
  edit('data.returns.slice(Math.max(0,t-9),t+1)', `data.returns.slice(Math.max(0,t-${cap - 1}),t+1)`);
  edit('sample.length===10', `sample.length===${cap}`);
  edit('sum(sample)/10', `sum(sample)/${cap}`);
  edit('(v-mean)**2))/9)', `(v-mean)**2))/${cap - 1})`);
  edit('Math.min(3,volatility===0?Infinity:.5/volatility)',
    `Math.min(${get('cap_max', 3)},volatility===0?Infinity:${get('cap_budget', .5)}/volatility)`);
  const ma = get('rel_ma', 10);
  edit('index<0||t<9', `index<0||t<${ma - 1}`);
  edit('let i=t-8;', `let i=t-${ma - 2};`);
  edit('level>total/10', `level>total/${ma}`);
  const mom = get('mom_scale', 1);
  edit('lookback:126,skip:21,', `lookback:${Math.round(126 * mom)},skip:${get('mom_skip', 21)},`);
  edit('[105,116,126,137,147]', round([105, 116, 126, 137, 147], mom));
  edit('weakness:{short:21,long:63,', `weakness:{short:${get('weak_short', 21)},long:${get('weak_long', 63)},`);
  edit('lag:1,lookback:126,onBp:50,offBelowBp:40',
    `lag:1,lookback:${get('bond_lb', 126)},onBp:${get('bond_on', 50)},offBelowBp:${get('bond_off', 40)}`);
  const gate = get('gate_scale', 1);
  edit('trend:Object.freeze([150,200,250]),slope:Object.freeze([10,21,42]),ma:Object.freeze([150,200,250]),'
      + 'months:Object.freeze([8,10,12]),momentum:Object.freeze([9,12,15])',
    `trend:${round([150, 200, 250], gate)},slope:${round([10, 21, 42], gate)},ma:${round([150, 200, 250], gate)},`
      + `months:${round([8, 10, 12], gate)},momentum:${round([9, 12, 15], gate)}`);
  // 优化候选（opt_check.py 用）：回撤闸的触发与恢复线；封顶随时生效 1=抄底仓位 2=全部多头
  if (p.dd_gate) {
    edit('if(dd<=-.2+1e-12)', `if(dd<=-${get('dd_trig', .2)}+1e-12)`);
    edit('else if(dd>=-.1-1e-12)', `else if(dd>=-${get('dd_rec', .1)}-1e-12)`);
  }
  if (p.cap_mode === 2) edit('active=stress||gfsiAbove;', 'active=true;');
  if (p.cap_mode === 1) {
    edit('stressBlueLimit(data,cfg,t,defaultAsset,x,cfg.gfsiAboveCapEnabled===true&&',
      'stressBlueLimit(data,cfg,t,defaultAsset,x,canFinance(r)||cfg.gfsiAboveCapEnabled===true&&');
    edit('const gfsiAbove=cfg.gfsiAboveCapEnabled===true&&', 'const gfsiAbove=canFinance(winner)||cfg.gfsiAboveCapEnabled===true&&');
  }
  edit('const REVISION_ZERO_DAYS=63;', `const REVISION_ZERO_DAYS=${get('rz_days', 63)};`);
  return loadEngine(edits.reduce((s, a) => replace(s, ...a), engineSource));
}

function patchedConfig(p) {
  const get = (k, d) => p[k] ?? d;
  const c = structuredClone(config);
  const rule = id => c.rules.find(r => r.id === id);
  rule('red').days = get('red_days', 30);
  rule('red_ad').days = get('red_ad_days', 30);
  rule('blue').value = get('blue_value', 3);
  rule('blue').steps = get('blue_steps', 10);
  rule('yellow').unlock.tdcThreshold = get('yel_tdc', 60);
  rule('yellow').unlock.repairPct = get('yel_repair', 3);
  rule('ccc_top').value = get('top_value', .7);
  rule('ccc_top').days = get('top_days', 63);
  rule('ccc_stress').value = get('stress_value', .25);
  rule('ccc_above').value = get('above_value', .5);
  rule('triangle').value = get('tri_value', 4);
  rule('triangle').days = get('tri_days', 34);
  rule('gfsi').value = get('gfsi_value', 4);
  rule('gfsi').days = get('gfsi_days', 53);
  c.baseExposure = get('base_exp', 3);
  c.band = get('band', .25);
  const rules = {
    on_red: 'red', on_red_ad: 'red_ad', on_blue: 'blue', on_yellow: 'yellow', on_top: 'ccc_top',
    on_stress: 'ccc_stress', on_above: 'ccc_above', on_tri: 'triangle', on_gfsi: 'gfsi',
  };
  for (const [k, id] of Object.entries(rules)) if (p[k] === 0) rule(id).action = 'ignore';
  const switches = {
    on_gate: 'bearGateEnabled', on_rz: 'revisionZeroGateReleaseEnabled', on_cap: 'cccStressBlueLimitEnabled',
    on_release: 'cccStressBbReleaseEnabled', on_bbconf: 'cccAboveBbConfirmEnabled',
    on_gfsi_above: 'gfsiAboveCapEnabled', on_blue_capcmp: 'blueCappedCompareEnabled',
  };
  for (const [k, name] of Object.entries(switches)) if (p[k] === 0) c[name] = false;
  if (p.on_vote === 0) delete c.momentum.lookbackVote;
  if (p.dd_gate) c.drawdownGateEnabled = true;
  if (p.on_mom === 0) c.asset = 'QQQ';
  return c;
}

const file = process.argv[2] ?? 'variants';
const variants = JSON.parse(await readFile(`${WORK}/${file}.json`, 'utf8'));
const out = variants.map(p => {
  try {
    const C = patchedEngine(p);
    const c = patchedConfig(p);
    const src = inputs(C, c);
    return C.run(src, {...c, end: src.meta.end}).metrics;
  } catch (e) {
    return {err: String(e)};
  }
});
await writeFile(`${WORK}/${file}_out.json`, JSON.stringify(out));
