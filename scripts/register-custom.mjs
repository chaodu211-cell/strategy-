import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {basename} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {registerCustomVersion,configDigest} from '../lib/custom-registration.js';
import {advanceLedger,queueTargets,publicLedger} from '../lib/forward-ledger.js';
import {extendDgs30} from './dgs30.mjs';
import {validateRevisionZeroAsset} from './revision-zero.mjs';
import {registeredBbInputs} from '../lib/validation-history.js';
import '../public/custom-backtest.js';
const C=globalThis.CustomBacktest,args=Object.fromEntries(process.argv.slice(2).reduce((a,x,i,all)=>i%2===0?[...a,[x.replace(/^--/,''),all[i+1]]]:a,[]));
if(!args.settings||!args.name||!args.id||!args.start||!args.at)throw new Error('须指定 --settings --name --id --start --at');
const read=async p=>JSON.parse(await readFile(p,'utf8')),save=async(p,x)=>writeFile(p,JSON.stringify(x,null,2)+'\n');
async function replayPrevious(old,current,targets,carry){
  if(!old?.points.length)throw new Error('旧策略没有可重放的收盘记录。');
  const evidenceByHash=new Map(),firstSeen=new Map();
  for(const filename of await readdir('tracking/evidence')){
    if(!filename.endsWith('.json'))continue;
    const raw=await readFile('tracking/evidence/'+filename),evidence=JSON.parse(raw);
    evidenceByHash.set(createHash('sha256').update(raw).digest('hex'),evidence);
    for(const row of evidence.modelRows){
      const seen=firstSeen.get(row.date);
      if(!seen||evidence.observedAt<seen)firstSeen.set(row.date,evidence.observedAt);
    }
  }
  const start=carry?carry.lastDate:old.points[0].date;
  // carry: continue from an earlier version's last close holdings instead of rebuying from cash.
  let replay={startDate:start,strategies:[{...current,startDate:start,registeredAt:old.registeredAt,
    ...(carry?{lastDate:carry.lastDate,amounts:{...carry.amounts},applied:carry.applied?{...carry.applied}:null,points:[]}:{})}]};
  if(carry){
    if(!(carry.lastDate<old.points[0].date))throw new Error('接续版本的最后收盘须早于旧版本首个记录。');
    const target=targets.get(carry.pending?.signalDate),seen=firstSeen.get(carry.pending?.signalDate);
    if(carry.pending&&carry.pending.signalDate>(carry.applied?.signalDate??'')){
      if(!target||!seen)throw new Error('接续缺少信号 '+carry.pending.signalDate);
      replay=queueTargets(replay,{[current.id]:target},seen);
      // Bottom signals that fired before the carried close were already acted on by the earlier version.
      const strategy=replay.strategies[0];
      for(const key of ['vixReversalSignalDate','gfsiSignalDate','revAccelSignalDate'])if(target[key]&&target[key]<=carry.lastDate)strategy.applied={...strategy.applied,[key]:target[key]};
    }
  }
  for(const p of old.points){
    const market=evidenceByHash.get(p.sourceHash)?.marketRows;
    const close=market?.find(r=>r.date===p.date);
    if(!close)throw new Error('历史回放缺少原收盘证据 '+p.date);
    if(carry)replay=advanceLedger(replay,market.filter(r=>r.date<p.date),{observedAt:close.closeAt,sourceHash:p.sourceHash});
    const prior=replay.strategies[0];
    if(p.signalDate&&p.signalDate!==prior.pending?.signalDate){
      const target=targets.get(p.signalDate),seen=firstSeen.get(p.signalDate);
      // A replayed point was recorded by an earlier version, whose registration already bounded it.
      const eligibleAt=!p.replayed&&old.registeredAt&&old.registeredAt>seen?old.registeredAt:seen;
      if(!target||!seen||p.signalDate>=p.date||!(Date.parse(eligibleAt)<Date.parse(close.closeAt)))throw new Error('历史回放缺少成交前的信号证据 '+p.signalDate);
      replay=queueTargets(replay,{[current.id]:target},eligibleAt);
    }
    replay=advanceLedger(replay,market.filter(r=>r.date<=p.date),{observedAt:p.observedAt,sourceHash:p.sourceHash});
    const point=replay.strategies[0].points.at(-1);
    if(point?.date!==p.date||point.signalDate!==p.signalDate)throw new Error('历史回放的信号或成交日期不一致 '+p.date);
  }
  for(const point of replay.strategies[0].points)point.replayed=true;
  const {points,lastDate,amounts,applied}=replay.strategies[0];
  if(points.length<old.points.length||lastDate!==old.lastDate)throw new Error('历史回放未覆盖全部旧记录。');
  return {points,lastDate,amounts,applied,replay:{start,through:lastDate,days:points.length,sourceStrategyId:old.id,...(carry?{carriedFrom:carry.id,carriedFromDate:carry.lastDate}:{})}};
}
const source=await readFile(args.settings),document=JSON.parse(source),panel=await read('public/custom-inputs.json');
const exportPanel=args['export-panel']?await read(args['export-panel']):panel;
if(document.inputHash!==exportPanel.meta.inputHash)throw new Error('设置导出的研究输入哈希与核验面板不一致。');
if(['researchVersion','start','end'].some(key=>exportPanel.meta[key]!==panel.meta[key])){
  throw new Error('设置导出与当前研究面板的版本或日期范围不一致。');
}
const config=await read('tracking/config.json'),previous=await read('tracking/state.json');
if(C.usesTriangle(document.config)||C.usesTriangle(config.custom))exportPanel.vixTermRelease=panel.vixTermRelease=await read('public/vix-term-release.json');
if(C.usesGfsi(document.config)||C.usesGfsi(config.custom))exportPanel.gfsiSignals=panel.gfsiSignals=await read('public/gfsi-signals.json');
if(C.usesBreadth(document.config)||C.usesBreadth(config.custom))exportPanel.breadthSignals=panel.breadthSignals=await read('public/breadth-signals.json');
const bbConfig=C.usesBb(document.config)?document.config:config.custom;
const bbOas=C.usesBb(bbConfig)?await read('public/bb-oas.json'):null;
const readsRevision=c=>C.usesRevisionZero(c)||C.usesRevisionAccel(c)||C.usesSeason(c),usesRevision=readsRevision(document.config);
const revisionZero=usesRevision||readsRevision(config.custom)?await read('public/revision-zero.json').then(validateRevisionZeroAsset):null;
// 新旧两版用到的盈利修正信号可能不同（如把加速灯换掉），各按自己的配置准备输入。
const frozenFor=c=>C.withRevisionInputs(C.withBbInputs(exportPanel,bbConfig,bbOas),c,revisionZero),frozen=frozenFor(document.config);
const validated=C.validate({...document.config,name:args.name},frozen);
const suppliedRules=new Set(document.config.rules.map(rule=>rule.id));
const custom={...validated,rules:validated.rules.filter(rule=>!(C.isBottomRule(rule.id)||['breadth','gfsi_top','rev_accel','season','season_hurt'].includes(rule.id))||suppliedRules.has(rule.id))};
const sourceCopy=structuredClone(document.config);sourceCopy.name=args.name;
// Legacy exports omitted these false switches. Preserve their version digest on re-import.
for(const key of ['cccAboveBbConfirmEnabled','cccStressBbReleaseEnabled','revisionZeroGateReleaseEnabled','gfsiAboveCapEnabled','blueCappedCompareEnabled']){
  if(!Object.hasOwn(sourceCopy,key))delete custom[key];
}
if(C.usesDgs30(custom)){
  const rates=await read('public/dgs30.json');
  if(document.audit?.dgs30CSVHash!==rates.csvSHA256)throw new Error('请用当前网页的动量规则重新生成回测并下载设置。');
  panel.dgs30=frozen.dgs30=rates.yieldsBp;
  if(sourceCopy.momentum&&sourceCopy.momentum.method===undefined)sourceCopy.momentum.method=C.DEFAULT_MOMENTUM_METHOD;
}
if(!isDeepStrictEqual(sourceCopy,custom))throw new Error('文件参数未完整保留。');
const backtest=C.run(frozen,custom);
const gfsiKeys=['gfsiSignalDates','gfsiRepeatDates','gfsiTopDates'].filter(key=>backtest.audit[key]);
if(gfsiKeys.some(key=>!isDeepStrictEqual(document.audit?.[key],backtest.audit[key]))){
  throw new Error('GFSI 信号记录已更新，请重新生成回测并下载设置。');
}
for(const key of ['cagr','mdd','mult','sharpe','turn_yr'])if(document.metrics?.[key]!==undefined&&Math.abs(backtest.metrics[key]-document.metrics[key])>1e-9)throw new Error('文件回测指标未复现 '+key);
const previousCustom=C.validate({...config.custom,rules:config.custom.rules.map(r=>r.id==='blue'?{...r,onlyIfNotLower:r.onlyIfNotLower??false}:r.id==='ccc_top'?{...r,stackWithCredit:r.stackWithCredit??false}:r.id==='yellow'?{...r,unlock:{...r.unlock,blueEnabled:r.unlock?.blueEnabled??false}}:r)},frozenFor(config.custom));
const result=registerCustomVersion(previous,config,custom,{id:args.id,startDate:args.start,registeredAt:args.at,sourceSettingsFile:basename(args.settings),sourceSettingsSHA256:createHash('sha256').update(source).digest('hex'),previousCustom});
if(result.idempotent){console.log(JSON.stringify({idempotent:true,id:args.id}));process.exit(0);}
if(exportPanel!==panel){
  // Verify the exported metrics on their original panel, then use today's
  // frozen inputs for the registered strategy's backtest and starting target.
  const current=C.withRevisionInputs(C.withBbInputs(panel,custom,bbOas),custom,revisionZero);
  const {range,metrics}=C.run(current,custom);
  result.audit.currentBacktest={inputHash:panel.meta.inputHash,range,metrics};
}
const extra=result.state.customRows||[];
for(const r of extra){panel.dates.push(r.date);panel.returns.push(r.returns);panel.costs.push(r.costs);panel.tradable.push(r.tradable);panel.signals.push(r.signals);panel.yellowContext.tdc.push(r.tdc);panel.yellowContext.qqqDrawdown52.push(r.dd52);}
if(C.usesDgs30(custom)){
  const csv=args['dgs30-csv']?await readFile(args['dgs30-csv'],'utf8'):null;
  const warning=await extendDgs30(panel,extra,csv===null?undefined:async()=>csv);
  if(warning)console.warn(warning);
  result.audit.dgs30CSVHash=document.audit.dgs30CSVHash;
}
panel.meta.end=panel.dates.at(-1);
if(C.usesTriangle(custom)){
  const live=await read('public/daily-live.json');
  if(C.hasTriangleCoverage(live.vixTermRelease,panel.meta.end))panel.vixTermRelease=live.vixTermRelease;
}
const extended=registeredBbInputs(panel,custom,extra,C.usesBb(custom)?(await read('public/daily-live.json')).customHistory:null,bbOas);
const inputs=C.withRevisionInputs(extended,custom,revisionZero);
const resolved=C.validate({...custom,end:panel.meta.end},inputs),memory=C.RULES.map(()=>-1e9);
const old=previous.strategies.find(s=>s.id===(config.customId||'custom-momentum'));
const carry=args['carry-from']?previous.strategies.find(s=>s.id===args['carry-from']):null;
if(args['carry-from']&&!carry?.lastDate)throw new Error('未找到可接续的版本 '+args['carry-from']);
const replayDates=new Set(args['replay-previous']==='true'?[...old?.points.map(p=>p.signalDate),carry?.pending?.signalDate].filter(Boolean):[]);
const targets=new Map(),version=configDigest(custom);
let latest;
for(let t=0;t<panel.dates.length;t++){
  const signalDate=panel.dates[t],publish=replayDates.has(signalDate)||t===panel.dates.length-1;
  const target=C.resolveTarget(inputs,resolved,t,memory,publish);
  if(!publish)continue;
  latest=C.publishedTarget(panel,t,target,version);
  targets.set(signalDate,latest);
}
if(args['replay-previous']==='true'){
  const current=result.state.strategies.find(s=>s.id===args.id);
  Object.assign(current,await replayPrevious(old,current,targets,carry));
  result.audit.replay=current.replay;
  result.config.notes=result.config.notes.filter(note=>!note.startsWith('自定义策略按本文件登记'));
  result.config.notes.push('自定义策略按本文件登记。历史回放按当前参数重算，后续每日跟踪接续该净值，旧版本归档。');
  result.state.configHash=result.audit.nextConfigHash=configDigest(result.config);
}
result.state=queueTargets(result.state,{[args.id]:latest},args.at);
for(const key of gfsiKeys)result.audit[key]=backtest.audit[key];
if(usesRevision)result.audit.revisionZero=backtest.audit.revisionZero;
result.audit.inputHash=document.inputHash;result.audit.backtestMetricsVerified=true;result.audit.initialTarget=result.state.strategies.find(s=>s.id===args.id).pending;
await mkdir('tracking/registrations',{recursive:true});await save('tracking/registrations/'+args.id+'.json',result.audit);await save('tracking/config.json',result.config);await save('tracking/state.json',result.state);await save('public/forward.json',publicLedger(result.state,result.state.lastCheck));
console.log(JSON.stringify({id:args.id,name:custom.name,startDate:args.start,registeredAt:args.at,configVersion:configDigest(custom),previousPointsPreserved:result.audit.previousPointsCount,initialSignal:result.audit.initialTarget.signalDate,initialWeights:result.audit.initialTarget.weights,backtestMetricsVerified:true}));
