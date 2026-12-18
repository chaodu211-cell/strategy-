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
import {customHistory,customMarketInput,customSignalInput,registeredBbInputs,validationHistory} from '../lib/validation-history.js';
import '../public/custom-backtest.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),C=globalThis.CustomBacktest;
const read=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=async(p,value)=>{const full=resolve(root,p);await mkdir(dirname(full),{recursive:true});await writeFile(full+'.tmp',JSON.stringify(value));await rename(full+'.tmp',full);};
const checkedAt=new Date().toISOString(),config=await read('tracking/config.json'),configHash=hash(config);
let state=await read('tracking/state.json');
if(state.configHash&&state.configHash!==configHash)throw new Error('跟踪参数已改变，请建立新的策略版本，不能覆写既有净值账本。');
state.configHash=configHash;
let status={checkedAt,status:'pending',message:'等待完整的ETF收盘行情与两个模型输入。',sources:[],warnings:[]};
let live=null,market,remote;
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
const version=seed.researchVersion;
const sameRelease=prior?.data?.meta?.researchVersion===version;
try{
  if(!process.argv.includes('--use-market-file'))execFileSync(process.env.PYTHON||'python3',[resolve(root,'scripts/fetch-forward-market.py')],{stdio:'inherit'});
  const fetched=await read('.runtime/market.json');
  if(fetched.schemaVersion!==1||fetched.health?.ok!==true||fetched.priceBasis!=='adjusted')throw new Error('行情未通过健康检查');
  market=fetched;
  const nativeFetch=async(url,options={})=>{
    const headers=new Headers(options.headers);
    if(new URL(url).hostname==='api.github.com'&&process.env.GITHUB_TOKEN)headers.set('Authorization','Bearer '+process.env.GITHUB_TOKEN);
    return fetch(url,{...options,headers});
  };
  const [modelSources,gfsiUpdate]=await Promise.all([
    loadRemoteSources(nativeFetch,market),
    loadGfsiSignals(nativeFetch,gfsiSignals).catch(error=>({error:error.message}))
  ]);
  remote=modelSources;
  try{
    const updated=await refreshBbOas(nativeFetch,remote.credit,bbOas);
    if(updated!==bbOas)await save(bbPath,updated);
    bbOas=updated;
  }catch(error){
    status.warnings.push('BB 利差更新失败，沿用已有数据。'+error.message);
  }
  try{
    const updated=await refreshRevisionZero(nativeFetch,revisionZero);
    if(updated!==revisionZero)await save(revisionZeroPath,updated);
    revisionZero=updated;
  }catch(error){
    status.warnings.push('盈利修正更新失败，沿用已有数据。'+error.message);
  }
  if(C.hasGfsiCoverage(gfsiUpdate,gfsiSignals?.through??'2000-01-01')){
    if(gfsiUpdate.sourceRevision!==gfsiSignals?.sourceRevision)await save(gfsiPath,gfsiUpdate);
    gfsiSignals=gfsiUpdate;
  }else if(C.usesGfsi(config.custom)){
    status.warnings.push('GFSI 更新未完成，沿用上次读数。'+(gfsiUpdate.error??''));
  }
  const breadthUpdate=remote.best?.breadth;
  if(C.hasBreadthCoverage(breadthUpdate,breadthSignals?.through??'2000-01-01')){
    if(breadthUpdate.sourceRevision!==breadthSignals?.sourceRevision||breadthUpdate.through!==breadthSignals?.through)await save(breadthPath,breadthUpdate);
    breadthSignals=breadthUpdate;
  }else if(C.usesBreadth(config.custom)){
    status.warnings.push('宽度背离更新未完成，沿用上次读数。');
  }
  const observedTriangle=remote.best?.data?.vix_term_release;
  if(C.hasTriangleCoverage(observedTriangle,vixTermRelease?.through??'2006-01-01'))vixTermRelease=observedTriangle;
  const observedAt=new Date().toISOString();
  const evidence={observedAt,marketFetchedAt:market.fetchedAt,sources:remote.sources,modelRows:remote.rows.filter(r=>r.date>(state.checkpoint?.date||'2026-10-22')),marketRows:market.rows.filter(r=>r.date>=(state.strategies.map(s=>s.lastDate).filter(Boolean).sort()[0]||config.startDate))};
  if(C.usesGfsi(config.custom))evidence.gfsiSignals=gfsiSignals;
  if(C.usesBreadth(config.custom))evidence.breadthSignals=breadthSignals;
  if(C.usesBb(config.custom))evidence.bbOas={commitSHA:bbOas?.commitSHA,csvSHA256:bbOas?.csvSHA256,through:bbOas?.through};
  if(C.usesRevisionZero(config.custom)&&revisionZero){
    const {commitSHA,htmlSHA256,through}=revisionZero;
    evidence.revisionZero={commitSHA,htmlSHA256,through};
  }
  const sourceHash=hash(evidence);
  // Value existing positions before observing new targets: late inputs never create past trades.
  state=advanceLedger(state,market.rows,{observedAt,sourceHash});
  const targets={};let calculated=null;
  if(remote.errors.length||!remote.best?.input||!remote.credit?.verified)status.warnings.push(...remote.errors,'模型未全部核验，已有持仓照常估值，暂停产生新目标。');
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
    const panel=await read('public/custom-inputs.json'),byMarket=new Map(market.rows.map((r,i)=>[r.date,{r,i}]));
    const triangleSeries=C.usesTriangle(config.custom)?vixTermRelease??await read('public/vix-term-release.json'):null;
    // The vix release is published a trading day after the fit model, and GFSI the morning after.
    // A row past either could never yield a target, so the newest row would block every run and the
    // strategy would keep an ever older target. Hold such rows until every input the rules read covers them.
    const inputEnd=[C.usesTriangle(config.custom)&&(triangleSeries?.through??''),C.usesGfsi(config.custom)&&(gfsiSignals?.through??''),C.usesBreadth(config.custom)&&(breadthSignals?.through??'')].filter(x=>x!==false).sort()[0];
    const extra=state.customRows||[],lastDate=extra.at(-1)?.date||panel.dates.at(-1);
    const fresh=remote.rows.filter(r=>r.date>lastDate),held=inputEnd===undefined?[]:fresh.filter(r=>r.date>inputEnd);
    if(held.length)status.warnings.push(`vix反转、GFSI 或宽度背离仅覆盖到 ${inputEnd||'（缺失）'}，自定义策略暂缓追加 ${held.map(r=>r.date).join('、')}，按已覆盖的最新信号日产生目标。`);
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
    for(const r of extra){panel.dates.push(r.date);panel.returns.push(r.returns);panel.costs.push(r.costs);panel.tradable.push(r.tradable);panel.signals.push(r.signals);panel.yellowContext.tdc.push(r.tdc);panel.yellowContext.qqqDrawdown52.push(r.dd52);}
    panel.meta.end=panel.dates.at(-1);
    // Registered v1 rules predate the comparison switch; pin their original behavior.
    // Browser defaults can change without silently changing a running strategy version.
    const registered={cccAboveBbConfirmEnabled:false,cccStressBbReleaseEnabled:false,revisionZeroGateReleaseEnabled:false,gfsiAboveCapEnabled:false,blueCappedCompareEnabled:false,...config.custom,rules:config.custom.rules.map(r=>r.id==='blue'?{...r,onlyIfNotLower:r.onlyIfNotLower??false}:r.id==='ccc_top'?{...r,stackWithCredit:r.stackWithCredit??false}:r.id==='yellow'?{...r,unlock:{...r.unlock,blueEnabled:r.unlock?.blueEnabled??false}}:r)};
    if(C.usesTriangle(registered)){
      panel.vixTermRelease=triangleSeries;
    }
    if(C.usesGfsi(registered))panel.gfsiSignals=gfsiSignals;
    if(C.usesBreadth(registered))panel.breadthSignals=breadthSignals;
    if(C.usesDgs30(registered)){
      panel.dgs30=(await read('public/dgs30.json')).yieldsBp;
      const warning=await extendDgs30(panel,extra);
      if(warning)status.warnings.push(warning);
    }
    if(C.usesTriangle(registered)&&!C.hasTriangleCoverage(panel.vixTermRelease,panel.meta.end)){
      status.warnings.push('vix反转信号尚未覆盖最新信号日，已登记自定义策略暂缓产生新目标。');
    }else if(C.usesGfsi(registered)&&!C.hasGfsiCoverage(gfsiSignals,panel.meta.end)){
      status.warnings.push('GFSI 底部信号尚未覆盖最新信号日，已登记自定义策略暂缓产生新目标。');
    }else if(C.usesBreadth(registered)&&!C.hasBreadthCoverage(breadthSignals,panel.meta.end)){
      status.warnings.push('宽度背离信号尚未覆盖最新信号日，已登记自定义策略暂缓产生新目标。');
    }else{
      const source=registeredBbInputs(panel,registered,extra,prior?.customHistory,bbOas,{deferOnMissingCoverage:true});
      if(!source){
        status.warnings.push('BB 利差未覆盖最新 CCC 源观测日，已登记自定义策略暂缓产生新目标。');
      }else{
        if(C.usesRevisionZero(registered)){
          const friday=previousReportFriday(panel.meta.end);
          if(friday>(revisionZero?.through??''))status.warnings.push('盈利修正周报未更新到 '+friday);
        }
        const custom=C.validate({...registered,end:panel.meta.end},source);
        if(!revisionZero)custom.revisionZeroGateReleaseEnabled=false;
        const inputs=C.withRevisionZeroInputs(source,custom,revisionZero),memory=C.RULES.map(()=>-1e9);
        const last=panel.dates.length-1;
        let latest;
        for(let t=0;t<=last;t++)latest=C.resolveTarget(inputs,custom,t,memory,t===last);
        targets[config.customId||'custom-momentum']=C.publishedTarget(inputs,last,latest,hash(config.custom));
      }
    }
    state=queueTargets(state,targets,new Date().toISOString());
  }
  const warnings=[...new Set([...status.warnings,...remote.warnings])];
  status={checkedAt,status:warnings.length?'degraded':'ok',message:warnings.length?'部分源数据需关注；仅使用完整已观测目标。':'日频更新已完成。',marketDate:market.as_of,fitDate:remote.best?.data.as_of||null,creditDate:remote.credit?.source.observationDate||null,sources:remote.sources,warnings,sourceHash};
  let data=calculated?.data||base;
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
  // Keep the entire transaction unchanged on a dependency or valuation error.
  state=await read('tracking/state.json');state.configHash=configHash;
  console.error('Daily update: '+error.message);
}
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
    customExtension=extension;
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
        const [daily,signals]=await Promise.all(['daily.csv','signals.csv'].map(file=>fetch(base+file).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.text();})));
        upstream.gfsi=gfsiSummary(daily,signals,gfsiSignals,calendar);
      }catch(error){status.warnings.push('GFSI 读数展示暂不可用：'+error.message);}
    }
  }
  if(Object.keys(upstream).length)live.upstream=upstream;
  live.monitor={...live.monitor,checkedAt,status:status.status,warnings:status.warnings};
}
state.lastCheck=status;
await save('tracking/state.json',state);await save('public/forward.json',{...publicLedger(state,status),...(validation?{validation}:{})});
if(live)await save('public/daily-live.json',live);
await save('public/update-status.json',status);
console.log(JSON.stringify({status:status.status,startDate:state.startDate,points:state.strategies.map(s=>({id:s.id,days:s.points.length,date:s.lastDate})),warnings:status.warnings}));
