import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import '../public/custom-backtest.js';
import {frozenInputs} from './robustness/lib.mjs';
import {breadthSnapshot} from '../worker/sources.js';

// 宽度背离（最优拟合 2026-12-18 加）：可选事件规则，默认不响应。不开启时任何已登记版本的结果都不能变。
const C=globalThis.CustomBacktest;
const I=frozenInputs();
const exeter=JSON.parse(readFileSync(new URL('../tracking/registrations/custom-exeter-15c.json',import.meta.url))).configSnapshot;
const SHA='a'.repeat(40);
const window={start:'2018-01-02',end:'2019-06-28'};

// 1. 默认与旧配置：缺这条规则时按不响应补齐，不要求宽度背离数据。
const breadthDefault=C.defaults().rules.find(r=>r.id==='breadth');
assert.equal(breadthDefault.action,'ignore');
assert.ok(!exeter.rules.some(r=>r.id==='breadth'),'登记配置里本来没有这条规则');
const validated=C.validate(exeter);
assert.equal(validated.rules.find(r=>r.id==='breadth').action,'ignore');
assert.equal(C.usesBreadth(exeter),false);
assert.equal(C.usesBreadth(validated),false);

// 2. 不开启时与改动前的引擎逐位一致（取加入前 1904b54 的引擎做对照；浅克隆缺这个提交时跳过）。
let previousSource=null;
try{previousSource=execFileSync('git',['show','1904b54:public/custom-backtest.js'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});}catch{}
if(previousSource&&!previousSource.includes("id:'breadth'")){
  const ctx={console,Date,Math,JSON,Number,Object,Array,Set,Map,WeakMap,Float64Array,Int8Array,Error,String,Boolean,isFinite,RegExp,Infinity,NaN,Symbol};
  ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(previousSource,ctx);
  const Old=ctx.CustomBacktest;
  const runWith=(E,cfg,extra)=>{const d=E.extendInputs(I.panel,null,I.rates,I.vix,cfg,I.gfsi,I.bb,I.rz,...extra);return E.run(d,cfg);};
  const cfg={...exeter,...window};
  const before=runWith(Old,cfg,[]),after=runWith(C,cfg,[]);
  const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);  // 两个 vm 环境的对象原型不同，按值比较
  assert.ok(same(after.history,before.history),'不开启时净值与旧引擎逐位一致');
  assert.ok(same(after.details.trades,before.details.trades),'不开启时交易与旧引擎一致');
  const withFile=runWith(C,cfg,[{sourceRevision:SHA,through:I.panel.meta.end,events:{'2018-09-28':true}}]);
  assert.ok(same(withFile.history,before.history),'有数据但规则不响应时也不改变结果');
}

// 3. 开启「清仓 30 天」：亮灯日起含当日 30 个交易日清仓，每个亮灯日重新起算。
const dates=I.panel.dates,at=d=>dates.indexOf(d);
const lit=['2018-01-23','2018-01-24'];
const series={sourceRevision:SHA,through:I.panel.meta.end,events:Object.fromEntries(lit.map(d=>[d,true]))};
const flatCfg={...exeter,...window,rules:[...exeter.rules,{id:'breadth',action:'flat',value:0,days:30,priority:99}]};
assert.equal(C.usesBreadth(flatCfg),true);
const data=C.extendInputs(I.panel,null,I.rates,I.vix,flatCfg,I.gfsi,I.bb,I.rz,series);
const cfg=C.validate(flatCfg,data),memory=C.RULES.map(()=>-1e9);
const targets=[];for(let t=0;t<=at('2018-04-30');t++)targets.push(C.resolveTarget(data,cfg,t,memory));
const last=at(lit[1]);
for(let t=at(lit[0]);t<last+30;t++)assert.ok(targets[t].activeRules.includes('breadth'),'窗口内生效 '+dates[t]);
assert.ok(!targets[last+30].activeRules.includes('breadth'),'最后亮灯日后第 30 个交易日到期');
assert.ok(!targets[at(lit[0])-1].activeRules.includes('breadth'),'亮灯前不生效');
const won=targets.filter(x=>x.winner==='breadth');
assert.ok(won.length>0&&won.every(x=>x.exposure===0),'作为最高优先级时清仓');
const result=C.run(data,flatCfg);
assert.ok(Object.values(result.details.points).some(p=>p.winningRule==='breadth'));

// 4. 覆盖不足：开启后数据须覆盖回测结束日；不开启则不检查。
const short={...series,through:'2018-06-29'};
const shortData=C.extendInputs(I.panel,null,I.rates,I.vix,flatCfg,I.gfsi,I.bb,I.rz,short);
assert.throws(()=>C.validate({...flatCfg,end:'2019-06-28'},shortData),/宽度背离信号未覆盖/);
assert.doesNotThrow(()=>C.validate({...exeter,...window},shortData));
for(const bad of [{...series,sourceRevision:'x'},{...series,events:{'2099-01-01':true}},{...series,events:{'2018-01-23':1}}])
  assert.equal(C.hasBreadthCoverage(bad,'2018-01-01'),false);

// 5. 续算行情：开启时信号截止日不越过宽度背离数据的覆盖日。
const ext={inputHash:I.panel.meta.inputHash,baseEnd:I.panel.meta.end,signalThrough:'2099-12-31',
  rows:[{date:'2099-12-30',returns:I.panel.returns.at(-1),costs:I.panel.costs.at(-1),tradable:I.panel.tradable.at(-1),signals:0,tdc:null,dd52:null}]};
const extended=C.extendInputs(I.panel,ext,null,I.vix,{...flatCfg,rules:flatCfg.rules.map(r=>r.id==='triangle'||r.id==='gfsi'?{...r,action:'ignore'}:r)},null,I.bb,I.rz,series);
assert.equal(extended.signalThrough,I.panel.meta.end);

// 6. 来源：快照记录过的日子用快照，其余用页面回算序列；旧页面没有序列时为 null。
const d4=['2026-12-14','2026-12-15','2026-12-16','2026-12-17'];
const snap=new Map([['2026-12-16',{'宽度背离':'0'}],['2026-12-17',{'宽度背离':'1'}],['2026-12-15',{'宽度背离':''}]]);
const snapResult=breadthSnapshot(d4,[false,true,true,false],snap,SHA,'2026-12-17');
assert.deepEqual(snapResult,{sourceRevision:SHA,through:'2026-12-17',events:{'2026-12-15':true,'2026-12-17':true}});
assert.equal(breadthSnapshot(d4,undefined,snap,SHA,'2026-12-17'),null);
assert.equal(breadthSnapshot(d4,[true],snap,SHA,'2026-12-17'),null);
assert.equal(C.hasBreadthCoverage(snapResult,'2026-12-17'),true);

// 7. 发布的数据文件格式有效。
const published=JSON.parse(readFileSync(new URL('../public/breadth-signals.json',import.meta.url)));
assert.ok(C.hasBreadthCoverage(published,I.panel.meta.end),'public/breadth-signals.json 覆盖研究面板');
console.log('breadth rule: default off, unchanged when off, flat window, coverage and source snapshot verified.');
