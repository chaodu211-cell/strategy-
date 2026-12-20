// Target of the registered custom strategy for any signal day already in the ledger, with the inputs
// and pinned defaults scripts/daily-update.mjs uses. For audited one-off corrections only
// (scripts/backfill-missed-close.mjs, scripts/requeue-pending.mjs).
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {registeredBbInputs} from './validation-history.js';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');

export async function registeredTargets(root,config,state){
  const read=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
  // Inputs exactly as daily-update.mjs reads them.
  const [panel,prior,gfsiSignals,breadthSignals,bbOas,revisionZero]=await Promise.all([
    read('public/custom-inputs.json'),read('public/daily-live.json'),read('public/gfsi-signals.json').catch(()=>null),
    read('public/breadth-signals.json').catch(()=>null),read('public/bb-oas.json').catch(()=>null),read('public/revision-zero.json').catch(()=>null)]);
  const vixTermRelease=prior?.vixTermRelease??await read('public/vix-term-release.json');
  const extra=state.customRows||[];
  for(const r of extra){panel.dates.push(r.date);panel.returns.push(r.returns);panel.costs.push(r.costs);panel.tradable.push(r.tradable);panel.signals.push(r.signals);panel.yellowContext.tdc.push(r.tdc);panel.yellowContext.qqqDrawdown52.push(r.dd52);}
  // Same pinned defaults as daily-update.mjs for registered v1 rules.
  const registered={cccAboveBbConfirmEnabled:false,cccStressBbReleaseEnabled:false,revisionZeroGateReleaseEnabled:false,gfsiAboveCapEnabled:false,blueCappedCompareEnabled:false,...config.custom,rules:config.custom.rules.map(r=>r.id==='blue'?{...r,onlyIfNotLower:r.onlyIfNotLower??false}:r.id==='ccc_top'?{...r,stackWithCredit:r.stackWithCredit??false}:r.id==='yellow'?{...r,unlock:{...r.unlock,blueEnabled:r.unlock?.blueEnabled??false}}:r)};
  if(C.usesTriangle(registered))panel.vixTermRelease=vixTermRelease;
  if(C.usesGfsi(registered))panel.gfsiSignals=gfsiSignals;
  if(C.usesBreadth(registered))panel.breadthSignals=breadthSignals;
  if(C.usesDgs30(registered)){
    panel.dgs30=(await read('public/dgs30.json')).yieldsBp;
    const lagDates=panel.dates.slice(panel.dates.length-extra.length-1,-1);
    extra.forEach((row,i)=>{if(Number.isInteger(row.dgs30LagBp))panel.dgs30[lagDates[i]]=row.dgs30LagBp;else if(!Object.hasOwn(panel.dgs30,lagDates[i]))panel.dgs30[lagDates[i]]=null;});
  }
  function targetAt(signalDate){
    const end=panel.dates.indexOf(signalDate);
    if(end<0)throw new Error('信号行不存在 '+signalDate);
    const cut=structuredClone({...panel,vixTermRelease:undefined,gfsiSignals:undefined,breadthSignals:undefined});
    for(const k of ['dates','returns','costs','tradable','signals'])cut[k]=cut[k].slice(0,end+1);
    for(const k of ['tdc','qqqDrawdown52'])cut.yellowContext[k]=cut.yellowContext[k].slice(0,end+1);
    cut.meta.end=signalDate;
    if(C.usesTriangle(registered)){cut.vixTermRelease=panel.vixTermRelease;if(!C.hasTriangleCoverage(cut.vixTermRelease,signalDate))throw new Error('vix反转未覆盖 '+signalDate);}
    if(C.usesGfsi(registered)){cut.gfsiSignals=panel.gfsiSignals;if(!C.hasGfsiCoverage(cut.gfsiSignals,signalDate))throw new Error('GFSI 未覆盖 '+signalDate);}
    if(C.usesBreadth(registered)){cut.breadthSignals=panel.breadthSignals;if(!C.hasBreadthCoverage(cut.breadthSignals,signalDate))throw new Error('宽度背离未覆盖 '+signalDate);}
    const rows=extra.filter(r=>r.date<=signalDate);
    const source=registeredBbInputs(cut,registered,rows,prior?.customHistory,bbOas,{deferOnMissingCoverage:true});
    if(!source)throw new Error('BB 利差未覆盖 '+signalDate);
    const custom=C.validate({...registered,end:signalDate},source);
    if(!revisionZero)custom.revisionZeroGateReleaseEnabled=false;
    const inputs=C.withRevisionZeroInputs(source,custom,revisionZero),memory=C.RULES.map(()=>-1e9);
    const last=cut.dates.length-1;let latest;
    for(let t=0;t<=last;t++)latest=C.resolveTarget(inputs,custom,t,memory,t===last);
    return C.publishedTarget(inputs,last,latest,hash(config.custom));
  }
  return targetAt;
}
