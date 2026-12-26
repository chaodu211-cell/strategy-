import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadGfsiSignals,loadRemoteSources} from '../worker/sources.js';
import {calculateLive,rebaseSeed} from '../lib/live-engine.js';
import {advanceLedger,queueTargets,publicLedger} from '../lib/forward-ledger.js';
import {latestModels} from '../worker/index.js';
import {gfsiSummary,vixSummary,revisionSummary} from '../lib/upstream-summary.js';
import {extendDgs30} from './dgs30.mjs';
import {refreshBbOas,validateBbAsset} from './bb-oas.mjs';
import {previousReportFriday,refreshRevisionZero,validateRevisionZeroAsset} from './revision-zero.mjs';
import {extendResearchHistory,portfolioTarget} from '../lib/research-history.js';
import {customHistory,customMarketInput,customSignalInput,registeredBbInputs,registeredRevisionInputs,validationHistory,withObserved} from '../lib/validation-history.js';
import {riverSets,refreshRiver,saveRiver,validateRiverAsset,provisionalRiver} from './river-signals.mjs';
import {provisionalRows,holdBb,outageTarget,outageAction,outages,extendAsset,mustHalve} from '../lib/provisional.js';
import '../public/custom-backtest.js';
import '../public/market-calendar.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),C=globalThis.CustomBacktest,M=globalThis.MarketCalendar;
const read=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=async(p,value)=>{const full=resolve(root,p);await mkdir(dirname(full),{recursive:true});await writeFile(full+'.tmp',JSON.stringify(value));await rename(full+'.tmp',full);};
const checkedAt=new Date().toISOString(),config=await read('tracking/config.json'),configHash=hash(config);
let state=await read('tracking/state.json');
if(state.configHash&&state.configHash!==configHash)throw new Error('跟踪参数已改变，请建立新的策略版本，不能覆写既有净值账本。');
state.configHash=configHash;
let status={checkedAt,status:'pending',message:'等待完整的ETF收盘行情与两个模型输入。',sources:[],warnings:[],notes:[]};
// notes：正常等待或读取一时失败，不亮灯；是否断更只看数据日期（MarketCalendar.check）。
let live=null,market,remote,coverage;
const [base,seed,prior,priorForward]=await Promise.all([read('public/data.json'),read('lib/live-seed.json'),
  read('public/daily-live.json').catch(()=>null),read('public/forward.json').catch(()=>null)]);
let vixTermRelease=prior?.vixTermRelease;
const gfsiPath='public/gfsi-signals.json';
let gfsiSignals=await read(gfsiPath).catch(()=>null);
// 宽度背离亮灯日（最优拟合页面与信号快照），供自定义规则「宽度背离」使用。
const breadthPath='public/breadth-signals.json';
let breadthSignals=await read(breadthPath).catch(()=>null);
const bbPath='public/bb-oas.json';
let bbOas=await read(bbPath).then(validateBbAsset).catch(()=>null);
const revisionZeroPath='public/revision-zero.json';
let revisionZero=await read(revisionZeroPath).then(validateRevisionZeroAsset).catch(()=>null);
// Exeter-River 的 16 套信号，只追加（scripts/river-signals.mjs）。
let riverSignals=await Promise.all([read('public/river-signals.json'),riverSets()]).then(([asset,sets])=>validateRiverAsset(asset,sets)).catch(()=>null);
const parallel=config.parallel??[],customs=[config.custom,...parallel.map(x=>x.custom)],anyUses=uses=>customs.some(uses);
const version=seed.researchVersion;
const sameRelease=prior?.data?.meta?.researchVersion===version;
const nativeFetch=async(url,options={})=>{
  const headers=new Headers(options.headers);
  if(new URL(url).hostname==='api.github.com'&&process.env.GITHUB_TOKEN)headers.set('Authorization','Bearer '+process.env.GITHUB_TOKEN);
  return fetch(url,{...options,headers});
};
// 冻结面板接上 rows：日更的真实信号行，断更时再接沿用行。
async function panelWith(rows,{triangle,gfsi,breadth},warn){
  const panel=await read('public/custom-inputs.json');
  for(const r of rows){panel.dates.push(r.date);panel.returns.push(r.returns);panel.costs.push(r.costs);panel.tradable.push(r.tradable);panel.signals.push(r.signals);panel.yellowContext.tdc.push(r.tdc);panel.yellowContext.qqqDrawdown52.push(r.dd52);}
  panel.meta.end=panel.dates.at(-1);
  if(anyUses(C.usesTriangle))panel.vixTermRelease=triangle;
  if(anyUses(C.usesGfsi))panel.gfsiSignals=gfsi;
  if(anyUses(C.usesBreadth))panel.breadthSignals=breadth;
  if(anyUses(C.usesDgs30)){
    panel.dgs30=(await read('public/dgs30.json')).yieldsBp;
    const warning=await extendDgs30(panel,rows);
    if(warning)warn(warning);
  }
  return panel;
}
// Newest target of one registered strategy, or null with a note while an input is behind.
function registeredTarget(settings,panel,rows,river,warn){
  // Registered v1 rules predate the comparison switch; pin their original behavior.
  // Browser defaults can change without silently changing a running strategy version.
  const registered={cccAboveBbConfirmEnabled:false,cccStressBbReleaseEnabled:false,revisionZeroGateReleaseEnabled:false,gfsiAboveCapEnabled:false,blueCappedCompareEnabled:false,...settings,rules:settings.rules.map(r=>r.id==='blue'?{...r,onlyIfNotLower:r.onlyIfNotLower??false}:r.id==='ccc_top'?{...r,stackWithCredit:r.stackWithCredit??false}:r.id==='yellow'?{...r,unlock:{...r.unlock,blueEnabled:r.unlock?.blueEnabled??false}}:r)};
  const defer=reason=>{warn(reason+`，${settings.name} 暂缓产生新目标。`);return null;};
  if(C.usesTriangle(registered)&&!C.hasTriangleCoverage(panel.vixTermRelease,panel.meta.end))return defer('vix反转信号尚未覆盖最新信号日');
  if(C.usesGfsi(registered)&&!C.hasGfsiCoverage(panel.gfsiSignals,panel.meta.end))return defer('GFSI 信号尚未覆盖最新信号日');
  if(C.usesBreadth(registered)&&!C.hasBreadthCoverage(panel.breadthSignals,panel.meta.end))return defer('宽度背离信号尚未覆盖最新信号日');
  const source=holdBb(registeredBbInputs(panel,registered,rows,prior?.customHistory,bbOas,{deferOnMissingCoverage:true}),rows);
  if(!source)return defer('BB 利差未覆盖最新 CCC 源观测日');
  const accel=C.usesRevisionAccel(registered);
  if(C.usesRevisionZero(registered)||accel){
    const friday=previousReportFriday(panel.meta.end),through=revisionZero?.through;
    if(friday>(through??'')){
      const weeks=(Date.parse(friday)-Date.parse(through))/6048e5;
      warn('盈利修正周报未更新到 '+friday+(!accel?'':weeks<=C.REVISION_ACCEL_CARRY?`，加速灯沿用 ${through} 的读数`:'，加速灯按熄灭处理'));
    }
  }
  if(C.usesSeason(registered)&&!revisionZero?.season?.rows.some(([month])=>month===panel.meta.end.slice(0,7)))warn(`财报季灯没有 ${panel.meta.end.slice(0,7)} 的读数，空仓时不做空`);
  const revised=registeredRevisionInputs(source,registered,revisionZero);
  let inputs=revised.inputs,last=panel.dates.length-1;
  if(C.usesEnsemble(registered)){
    // Calculate through the last day all 16 sets cover; an unchanged signal date queues nothing.
    if(!C.hasEnsembleCoverage(river,base.meta.backtestEnd))return defer('16 套信号缺失');
    last=panel.dates.findLastIndex(d=>d<=river.through);
    inputs=C.withEnsembleInputs({...inputs,signalThrough:panel.dates[last]},registered,river);
  }
  const custom=C.validate({...revised.settings,end:panel.meta.end},inputs);
  return C.publishedTarget(inputs,last,C.targetSeries(inputs,custom,last,true).at(-1),hash(settings));
}
// 每项数据覆盖到哪个信号日。本次没读到的来源沿用上次记录的日期。
function measure(){
  const before=state.lastCheck?.coverage??{},observed=remote?.credit?.verified?remote.credit.source.observationDate:before.creditObserved??state.lastCheck?.creditDate??null;
  const later=(a,b)=>[a,b].filter(Boolean).sort().at(-1)??null;
  return {price:later(market?.as_of,market?null:later(before.price,state.strategies.filter(x=>!x.archivedAt).map(x=>x.lastDate).filter(Boolean).sort().at(-1))),
    fit:remote?.best?.data.as_of??before.fit??null,vix:vixTermRelease?.through??null,gfsi:gfsiSignals?.through??null,
    credit:M.creditThrough(observed),creditObserved:observed,river:riverSignals?.through??null};
}
const usedSources=custom=>['fit',...(C.usesTriangle(custom)?['vix']:[]),...(C.usesGfsi(custom)?['gfsi']:[]),'credit',...(C.usesEnsemble(custom)?['river']:[])];
const tracked=[{id:config.customId||'custom-momentum',custom:config.custom},...parallel];
/** 收盘前 3 小时起仍缺信号：断更的那项沿用最后状态，其余照常计算。依据见 docs/data-outage.md。 */
async function queueProvisional(state){
  const at=M.moment(Date.now()),S=at.signalDate,entry=id=>state.strategies.find(x=>x.id===id&&!x.archivedAt);
  const real=t=>t&&!t.provisional&&t.signalDate>=S,due=tracked.filter(({id})=>entry(id)&&!real(entry(id).pending));
  if(!at.inWindow||!due.length||!market||market.as_of<S)return state;
  const last=state.customRows?.at(-1);if(!last?.readings)throw new Error('缺少最后一行真实信号');
  // BB 与 CCC 同仓库发布；BB 单独落后时按两者较早的一天算。
  const creditThrough=[coverage.credit,M.creditThrough(bbOas?.through)].filter(Boolean).sort()[0]??null,seen={...coverage,credit:creditThrough,...(creditThrough<coverage.credit?{creditObserved:bbOas.through}:{})};
  const panel0=await read('public/custom-inputs.json'),rows=last.date<S?provisionalRows({symbols:panel0.symbols,last,through:S,marketRows:market.rows,best:remote?.best,credit:remote?.credit,creditThrough}):[];
  const all=[...state.customRows,...rows.map(x=>({...x}))],quiet=()=>{};
  const panel=await panelWith(all,{triangle:extendAsset(vixTermRelease,S),gfsi:extendAsset(gfsiSignals,S),breadth:extendAsset(breadthSignals,S)},quiet);
  const targets={};
  for(const {id,custom} of due)try{
    const river=C.usesEnsemble(custom)&&riverSignals?await provisionalRiver(nativeFetch,{best:remote?.best,credit:remote?.credit,gfsiSignals,creditThrough},panel.dates,riverSignals):riverSignals;
    const target=registeredTarget(custom,panel,all,river,quiet);
    if(target?.signalDate!==S)throw new Error('沿用信号未覆盖 '+S);
    let frozen=outages(seen,S,usedSources(custom));
    if(frozen.length>1)frozen=frozen.filter(x=>x.id!=='river');   // 16 套信号由前几项算出，不重复列
    if(!frozen.length)throw new Error('数据已齐全，但没有算出目标');
    targets[id]=outageTarget(target,frozen,S);
    status.warnings.push(custom.name+'：'+outageAction(targets[id]));
  }catch(error){status.warnings.push(custom.name+' 断更应对未完成，沿用上一个目标：'+error.message);}
  return queueTargets(state,targets,new Date().toISOString());
}
/** 没有新价格就无法重算；断满 5 天才把上一个目标砍半。 */
function queuePriceOutage(state){
  const at=M.moment(Date.now()),frozen=outages(coverage,at.signalDate,['price']);
  if(!at.inWindow||!mustHalve(frozen))return state;
  const targets={};
  for(const {id,custom} of tracked){
    const pending=state.strategies.find(x=>x.id===id&&!x.archivedAt)?.pending;if(!pending)continue;
    targets[id]=outageTarget(pending,frozen,at.signalDate);
    status.warnings.push(custom.name+'：'+outageAction(targets[id]));
  }
  return queueTargets(state,targets,new Date().toISOString());
}
try{
  if(!process.argv.includes('--use-market-file'))execFileSync(process.env.PYTHON||'python3',[resolve(root,'scripts/fetch-forward-market.py')],{stdio:'inherit'});
  const fetched=await read('.runtime/market.json');
  if(fetched.schemaVersion!==1||fetched.health?.ok!==true||fetched.priceBasis!=='adjusted')throw new Error('行情未通过健康检查');
  market=fetched;
  // 半日市 13:00 收盘；抓取脚本一律写 16:00。
  for(const row of market.rows)if(M.isSession(row.date))row.closeAt=M.closeAt(row.date);
  const filled=Object.keys(market.health.filled??{});
  if(filled.length)status.notes.push(`${market.as_of} 雅虎日线缺收盘价，${filled.join('、')} 用备份价格补上。`);
  status.notes.push(...market.health.notes??[]);
  const [modelSources,gfsiUpdate]=await Promise.all([
    loadRemoteSources(nativeFetch,market),
    loadGfsiSignals(nativeFetch,gfsiSignals).catch(error=>({error:error.message}))
  ]);
  remote=modelSources;
  // QQQ 收盘与最优拟合页面（stockanalysis 来源）核对；对不上的最新一天先不入账。
  const checkDate=remote.best?.data.as_of,ours=market.qqqClose?.[checkDate],theirs=remote.best?.data.series.ndx.at(-1);
  if(ours>0&&theirs>0&&Math.abs(ours/theirs-1)>.005){
    const booked=state.strategies.some(x=>!x.archivedAt&&x.lastDate>=checkDate);
    status.warnings.push(`${checkDate} QQQ 收盘价两个来源不一致：雅虎 ${ours.toFixed(2)}，最优拟合 ${theirs.toFixed(2)}。${booked?'该日已入账。':'该日暂不入账。'}`);
    if(!booked&&checkDate===market.as_of){
      market.rows.pop();market.as_of=market.rows.at(-1).date;
      remote.rows=remote.rows.filter(x=>x.date<=market.as_of);
    }
  }
  try{
    const updated=await refreshBbOas(nativeFetch,remote.credit,bbOas);
    if(updated!==bbOas)await save(bbPath,updated);
    bbOas=updated;
  }catch(error){
    status.notes.push('BB 利差更新失败，沿用已有数据。'+error.message);
  }
  try{
    const updated=await refreshRevisionZero(nativeFetch,revisionZero);
    if(updated!==revisionZero)await save(revisionZeroPath,updated);
    revisionZero=updated;
  }catch(error){
    status.notes.push('盈利修正更新失败，沿用已有数据。'+error.message);
  }
  if(C.hasGfsiCoverage(gfsiUpdate,gfsiSignals?.through??'2000-01-01')){
    if(gfsiUpdate.sourceRevision!==gfsiSignals?.sourceRevision)await save(gfsiPath,gfsiUpdate);
    gfsiSignals=gfsiUpdate;
  }else if(anyUses(C.usesGfsi)){
    status.notes.push('GFSI 更新未完成，沿用上次读数。'+(gfsiUpdate.error??''));
  }
  const breadthUpdate=remote.best?.breadth;
  if(C.hasBreadthCoverage(breadthUpdate,breadthSignals?.through??'2000-01-01')){
    if(breadthUpdate.sourceRevision!==breadthSignals?.sourceRevision||breadthUpdate.through!==breadthSignals?.through)await save(breadthPath,breadthUpdate);
    breadthSignals=breadthUpdate;
  }else if(anyUses(C.usesBreadth)){
    status.notes.push('宽度背离更新未完成，沿用上次读数。');
  }
  const observedTriangle=remote.best?.data?.vix_term_release;
  if(C.hasTriangleCoverage(observedTriangle,vixTermRelease?.through??'2006-01-01'))vixTermRelease=observedTriangle;
  const panel=await read('public/custom-inputs.json');
  if(anyUses(C.usesEnsemble)&&remote.best?.data&&remote.credit?.verified&&remote.rows.length){
    try{
      if(!riverSignals)throw new Error('缺少已存档的信号');
      const modelEnd=remote.rows.at(-1).date;
      const dates=[...panel.dates,...market.rows.map(r=>r.date).filter(d=>d>panel.dates.at(-1)&&d<=modelEnd)];
      const updated=await refreshRiver(nativeFetch,remote,gfsiSignals,dates,riverSignals);
      if(updated!==riverSignals)await saveRiver(updated);
      riverSignals=updated;
    }catch(error){
      status.notes.push('Exeter-River 的 16 套信号更新未完成，沿用上次读数。'+error.message);
    }
  }
  const observedAt=new Date().toISOString();
  const evidence={observedAt,marketFetchedAt:market.fetchedAt,sources:remote.sources,modelRows:remote.rows.filter(r=>r.date>(state.checkpoint?.date||'2026-10-22')),marketRows:market.rows.filter(r=>r.date>=(state.strategies.map(s=>s.lastDate).filter(Boolean).sort()[0]||config.startDate))};
  if(anyUses(C.usesGfsi))evidence.gfsiSignals=gfsiSignals;
  if(anyUses(C.usesBreadth))evidence.breadthSignals=breadthSignals;
  if(anyUses(C.usesBb))evidence.bbOas={commitSHA:bbOas?.commitSHA,csvSHA256:bbOas?.csvSHA256,through:bbOas?.through};
  if(anyUses(c=>C.usesRevisionZero(c)||C.usesRevisionAccel(c)||C.usesSeason(c))&&revisionZero){
    const {commitSHA,htmlSHA256,through}=revisionZero;
    evidence.revisionZero={commitSHA,htmlSHA256,through};
  }
  if(anyUses(C.usesEnsemble)&&riverSignals)evidence.riverSignals={sources:riverSignals.sources,through:riverSignals.through,dates:riverSignals.dates.slice(-10),codes:riverSignals.codes.slice(-10)};
  const sourceHash=hash(evidence);
  // Value existing positions before observing new targets: late inputs never create past trades.
  state=advanceLedger(state,market.rows,{observedAt,sourceHash});
  const targets={};let calculated=null;
  if(remote.errors.length||!remote.best?.input||!remote.credit?.verified)status.notes.push(...remote.errors,'模型未全部核验，已有持仓照常估值，等待真实信号。');
  else{
    const switching=state.checkpoint?.researchVersion!==version;
    const oldSeed=switching?seed:state.checkpoint;
    const checkpoint=rebaseSeed(oldSeed,market.rows);
    calculated=calculateLive(base,checkpoint,remote.rows.filter(r=>r.date>checkpoint.date));
    if(calculated.blocked.length)throw new Error(calculated.blocked.map(b=>b.id+': '+b.reason).join('; '));
    if(switching&&calculated.checkpoint.date<(state.checkpoint?.date??seed.date))throw new Error('新版目标尚未覆盖旧账本的信号日期');
    state.checkpoint=calculated.checkpoint;
    if(switching){
      for(const strategy of state.strategies.filter(s=>seed.config[s.id])){
        delete strategy.pending;
        strategy.configVersion=version;
      }
    }
    // An unchanged checkpoint needs its complete last target, rather than the historical base card.
    for(const s of calculated.data.strategies){
      const saved=state.strategies.find(x=>x.id===s.id)?.pending;
      if(s.signalDate!==state.checkpoint.strategies[s.id].date){if(saved)targets[s.id]=saved;continue;}
      targets[s.id]={...portfolioTarget(s),configVersion:version};
    }
    const byMarket=new Map(market.rows.map((r,i)=>[r.date,{r,i}]));
    const triangleSeries=anyUses(C.usesTriangle)?vixTermRelease??await read('public/vix-term-release.json'):null;
    // The vix release is published a trading day after the fit model, and GFSI the morning after.
    // A row past either could never yield a target, so the newest row would block every run and the
    // strategy would keep an ever older target. Hold such rows until every input the rules read covers them.
    const inputEnd=[anyUses(C.usesTriangle)&&(triangleSeries?.through??''),anyUses(C.usesGfsi)&&(gfsiSignals?.through??''),anyUses(C.usesBreadth)&&(breadthSignals?.through??'')].filter(x=>x!==false).sort()[0];
    const extra=state.customRows||[],lastDate=extra.at(-1)?.date||panel.dates.at(-1);
    const fresh=remote.rows.filter(r=>r.date>lastDate),held=inputEnd===undefined?[]:fresh.filter(r=>r.date>inputEnd);
    if(held.length)status.notes.push(`vix反转、GFSI 或宽度背离仅覆盖到 ${inputEnd||'（缺失）'}，自定义策略暂缓追加 ${held.map(r=>r.date).join('、')}，按已覆盖的最新信号日产生目标。`);
    for(const row of fresh.filter(r=>!held.includes(r))){
      const {r,i}=byMarket.get(row.date)||{};if(!r||i<1)throw new Error('自定义跟踪缺少连续行情');
      const expected=market.rows[i-1].date;
      if(expected!==(extra.at(-1)?.date||panel.dates.at(-1)))throw new Error('自定义信号缺日，停止追加目标 '+row.date);
      const before=market.rows[i-1];
      const marketInput=customMarketInput(panel.symbols,before,r);
      const peak=Math.max(...market.rows.slice(Math.max(0,i-251),i+1).map(x=>x.prices.QQQ));
      extra.push({...marketInput,...customSignalInput(row),dd52:r.prices.QQQ/peak-1});
    }
    state.customRows=extra;
    const note=x=>status.notes.push(x),full=await panelWith(extra,{triangle:triangleSeries,gfsi:gfsiSignals,breadth:breadthSignals},note);
    const mainTarget=registeredTarget(config.custom,full,extra,riverSignals,note);
    if(mainTarget)targets[config.customId||'custom-momentum']=mainTarget;
    for(const {id,custom} of parallel){
      // A parallel strategy never holds up the others.
      try{
        const target=registeredTarget(custom,full,extra,riverSignals,note);
        if(target)targets[id]=target;
      }catch(error){status.warnings.push(custom.name+' 目标计算未完成：'+error.message);}
    }
    state=queueTargets(state,targets,new Date().toISOString());
  }
  status.notes.push(...remote.warnings);
  coverage=measure();
  try{state=await queueProvisional(state);}
  catch(error){status.warnings.push('断更应对未完成，沿用上一个目标：'+error.message);}
  const warnings=[...new Set(status.warnings)],notes=[...new Set(status.notes)];
  status={checkedAt,status:warnings.length?'degraded':'ok',message:warnings.length?'部分源数据需关注；仅使用完整已观测目标。':'日频更新已完成。',marketDate:market.as_of,fitDate:remote.best?.data.as_of||null,creditDate:remote.credit?.source.observationDate||null,sources:remote.sources,warnings,notes,sourceHash};
  let data=calculated?.data||structuredClone(base);   // base 是回测续算的起点，不能就地改
  // Keep the last complete daily cards when the source model is unavailable.
  if(sameRelease&&prior?.data){const priorById=new Map(prior.data.strategies.map(s=>[s.id,s]));data.strategies=data.strategies.map(s=>priorById.get(s.id)?.signalDate>s.signalDate?priorById.get(s.id):s);const dates=data.strategies.map(s=>s.signalDate).sort();data.meta.signalDate=dates[0];}
  if(!calculated&&sameRelease&&prior?.data)live=prior;
  else live={data,monitor:{checkedAt,pollSeconds:60,status:status.status,sources:remote.sources,warnings,blocked:remote.errors.length?data.strategies.map(s=>({id:s.id,reason:status.message})):[],updates:calculated?.updates||[],portfolioDate:data.meta.signalDate}};
  live.data.models=latestModels(live.data,remote);
  live.data.meta.currentModelDates={fit:live.data.models.fit.signalDate,credit:live.data.models.credit.observationDate};
  // calculateLive only sets this when it consumes a new row; otherwise the research snapshot's date would show.
  const usedCredit=remote.rows?.find(r=>r.date===live.data.meta.signalDate)?.credit?.observationDate
    ??(prior?.data?.meta?.signalDate===live.data.meta.signalDate?prior.data.meta.cccObservationDate:null);
  if(usedCredit&&usedCredit>(live.data.meta.cccObservationDate??''))live.data.meta.cccObservationDate=usedCredit;
  await save('tracking/evidence/'+checkedAt.replace(/[:.]/g,'-')+'.json',evidence);
}catch(error){
  status={...status,status:'error',message:'本次更新未完成，保留已记录净值与目标。',warnings:[error.message]};
  coverage=measure();
  // Keep the entire transaction unchanged on a dependency or valuation error.
  state=await read('tracking/state.json');state.configHash=configHash;
  console.error('Daily update: '+error.message);
}
state=queuePriceOutage(state);
let researchHistory=sameRelease?prior?.researchHistory:null;
const registration=state.strategies.find(s=>s.id===config.customId&&!s.archivedAt);
let validation=sameRelease&&priorForward?.validation?.customVersion===registration?.configVersion?priorForward?.validation:null;
let customExtension=sameRelease?prior?.customHistory:null;
if(market){
  try{
    const [daily,details]=await Promise.all([read('public/history-daily.json'),read('public/history-positions.json')]);
    researchHistory=extendResearchHistory(base,seed,daily,details,market.rows,remote?.rows??[],researchHistory,checkedAt);
  }catch(error){
    status.warnings.push('回测行情续算：'+error.message);
    if(status.status==='ok'){status.status='degraded';status.message='回测行情续算待补查。';}
  }
}
if(researchHistory&&registration){
  try{
    const [daily,details,panel,rates,vix]=await Promise.all([
      read('public/history-daily.json'),read('public/history-positions.json'),read('public/custom-inputs.json'),
      read('public/dgs30.json'),vixTermRelease??read('public/vix-term-release.json')
    ]);
    const extension=customHistory(panel,researchHistory,state.customRows??[],market?.rows??[],customExtension);
    const updated=validationHistory(daily,details,researchHistory,panel,extension,rates,vix,registration,gfsiSignals,bbOas,revisionZero,breadthSignals);
    updated.strategies[registration.id]=withObserved(updated.strategies[registration.id],registration.points);
    customExtension=extension;
    const parallelVersions={};
    for(const {id,custom} of parallel){
      const entry=state.strategies.find(s=>s.id===id&&!s.archivedAt),before=validation;
      if(!entry)continue;
      try{
        const extra=validationHistory(daily,details,researchHistory,panel,extension,rates,vix,entry,gfsiSignals,bbOas,revisionZero,breadthSignals,riverSignals);
        updated.strategies[id]=withObserved(extra.strategies[id],entry.points);
        parallelVersions[id]={customVersion:extra.customVersion,customSignalThrough:extra.customSignalThrough,latestTarget:extra.latestTarget};
      }catch(error){
        status.warnings.push(custom.name+' 样本外检验续算：'+error.message);
        if(status.status==='ok')status.status='degraded';
        if(before?.parallel?.[id]?.customVersion===entry.configVersion&&before.strategies[id]){
          updated.strategies[id]=before.strategies[id];parallelVersions[id]=before.parallel[id];
        }
      }
    }
    if(parallel.length)updated.parallel=parallelVersions;
    validation=updated;
  }catch(error){
    status.warnings.push('样本外检验续算：'+error.message);
    if(status.status==='ok')status.status='degraded';
  }
}
live??=sameRelease?prior:{data:base,monitor:{pollSeconds:60,sources:status.sources,portfolioDate:base.meta.signalDate}};
if(live){
  live.researchHistory=researchHistory;
  if(customExtension)live.customHistory=customExtension;
  if(vixTermRelease)live.vixTermRelease=vixTermRelease;
  // 上游检测模型的当前读数，仅供页面展示，不参与持仓计算。
  const calendar=remote?.best?.data?.series?.dates??market?.rows?.map(r=>r.date)??[];
  const upstream={...(live.upstream??{})};
  if(calendar.length){
    if(vixTermRelease)upstream.vix=vixSummary(vixTermRelease,calendar);
    if(revisionZero)upstream.revision=revisionSummary(revisionZero,calendar);
    if(gfsiSignals?.sourceRevision){
      try{
        const base=`https://raw.githubusercontent.com/chaodu211-cell/GFSI/${gfsiSignals.sourceRevision}/output/web/`;
        const [daily,signals,state]=await Promise.all(['daily.csv','signals.csv','status.json'].map(file=>fetch(base+file).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.text();})));
        const days=id=>config.custom.rules.find(r=>r.id===id)?.days;
        upstream.gfsi=gfsiSummary(daily,signals,JSON.parse(state),gfsiSignals,calendar,{bottom:days('gfsi'),top:days('gfsi_top')});
      }catch(error){status.notes.push('GFSI 读数展示暂不可用：'+error.message);}
    }
  }
  if(Object.keys(upstream).length)live.upstream=upstream;
  live.monitor={...live.monitor,checkedAt,status:status.status,warnings:status.warnings};
}
// 灯只看两件事：数据日期是否断更，计算是否出错。
const freshness=M.check(coverage,Date.parse(checkedAt));
status.coverage=coverage;status.notes=[...new Set(status.notes)];
if(freshness.stale.length){
  status.warnings=[...new Set([...freshness.stale.map(x=>M.describe(x)+'。'),...status.warnings])];
  if(status.status!=='error'){status.status='stale';status.message='有数据断更，见下方说明。';}
}else if(status.status==='degraded')status.message='本次计算有未完成的部分，见下方说明。';
if(live?.monitor)live.monitor={...live.monitor,status:status.status,warnings:status.warnings,notes:status.notes,coverage};
state.lastCheck=status;
await save('tracking/state.json',state);await save('public/forward.json',{...publicLedger(state,status),...(validation?{validation}:{})});
if(live)await save('public/daily-live.json',live);
await save('public/update-status.json',status);
console.log(JSON.stringify({status:status.status,startDate:state.startDate,points:state.strategies.map(s=>({id:s.id,days:s.points.length,date:s.lastDate})),warnings:status.warnings}));
