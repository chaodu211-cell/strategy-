/**
 * 断更应对：到了收盘前仍缺信号时，断掉的那项沿用最后一次状态，其余照常计算；CCC 或价格断满 5 个信号日，仓位砍半。
 * 这里算出的行只用于当次目标，不写进 state.customRows；数据补齐后由真实读数重算。依据见 docs/data-outage.md。
 */
import '../public/market-calendar.js';
import {customMarketInput,customSignalInput} from './validation-history.js';
const M=globalThis.MarketCalendar,STATES=(1<<7)|(1<<8);   // CCC 压力、CCC 高于均线是持续状态，断更时保持；其余是一次性信号，视为未触发

/** previous: 最后一行（真实或已沿用）；fit、credit 为 null 表示这一天没有该来源的读数。 */
export function carriedRow(previous,market,{fit,credit},drawdown){
  const [temperature,tdc,spread,ma200,percentile,observationDate]=previous.readings;
  const f=fit??{red:false,red_ad:false,blue:false,blue_soft:false,yellow:false,temp_red:temperature,tdc:previous.tdc??tdc};
  const c=credit??{top:false,bot:false,stress:!!(previous.signals&(1<<7)),above200:!!(previous.signals&(1<<8)),spread,ma200,percentile,observationDate};
  return {...market,...customSignalInput({fit:f,credit:c}),dd52:drawdown,...(credit?{}:{creditCarried:true})};
}

/** 从 last 之后到 through 的每个交易日各补一行。 */
export function provisionalRows({symbols,last,through,marketRows,best,credit,creditThrough}){
  const fits=new Map((best?.rows??[]).map(r=>[r.date,r.fit])),series=credit?.verified?credit.series:[],rows=[];
  let previous=last;
  marketRows.forEach((row,i)=>{
    if(row.date<=last.date||row.date>through)return;
    if(marketRows[i-1]?.date!==previous.date)throw new Error('缺少连续行情 '+row.date);
    let lagged=row.date<=(creditThrough??'')?series.findLast(r=>r.date<row.date):null;
    if(lagged&&![lagged.spread,lagged.ma200,lagged.percentile].every(Number.isFinite))lagged=null;
    const peak=Math.max(...marketRows.slice(Math.max(0,i-251),i+1).map(x=>x.prices.QQQ));
    previous=carriedRow(previous,customMarketInput(symbols,marketRows[i-1],row),{fit:fits.get(row.date)??null,credit:lagged??null},row.prices.QQQ/peak-1);
    rows.push(previous);
  });
  if(previous.date!==through)throw new Error('行情未覆盖 '+through);
  return rows;
}

/** CCC 沿用期间，BB 的确认与回落状态一并保持；否则重复读数会让 10 日均线自己漂移，误解除压力封顶。 */
export function holdBb(inputs,rows){
  if(!inputs?.bbReadings||!rows.some(r=>r.creditCarried))return inputs;
  const bbReadings=[...inputs.bbReadings],start=inputs.dates.length-rows.length;
  rows.forEach((r,i)=>{if(r.creditCarried)bbReadings[start+i]=bbReadings[start+i-1];});
  return {...inputs,bbReadings};
}
export const extendAsset=(asset,through)=>asset?.through&&asset.through<through?{...asset,through}:asset;

/** 断更中的来源（按信号日 signalDate 计）。 */
export function outages(coverage,signalDate,ids){
  return ids.filter(id=>(coverage[id]??'')<signalDate).map(id=>({id,name:M.SOURCES[id],through:coverage[id]??null,
    ...(id==='credit'?{observed:coverage.creditObserved??null}:{}),missing:coverage[id]?M.sessionsAfter(coverage[id],signalDate):null}));
}
export const mustHalve=frozen=>frozen.some(x=>['credit','price'].includes(x.id)&&(x.missing??0)>=M.HALVE_AFTER);

const HALVED='断更减半';
export const outageAction=target=>{
  const {price,halved}=target.provisional;
  return `${price?'没有新价格，无法重算，沿用上一个目标':'断更的部分沿用最后一次状态，其余信号照常计算'}${halved?`；已断满 ${M.HALVE_AFTER} 个信号日，仓位砍半`:''}。`;
};
/** 给目标加上断更标记；满 5 天的砍半。frozen 为空时原样返回。 */
export function outageTarget(target,frozen,signalDate){
  if(!frozen.length)return target;
  const full=target.provisional?.fullWeights??target.weights,halved=mustHalve(frozen);
  const base=(target.reasons??[]).slice(target.provisional?1:0);
  let weights=full,allocationBreakdown=target.allocationBreakdown;
  if(allocationBreakdown){
    const steps=allocationBreakdown.steps.filter(x=>x.label!==HALVED),before=steps.at(-1)?.after??steps.at(-1)?.value??allocationBreakdown.baseExposure;
    if(halved)steps.push({kind:'multiply',label:HALVED,value:.5,before,after:before/2});
    allocationBreakdown={...allocationBreakdown,steps};
  }
  if(halved){
    weights=Object.fromEntries(Object.entries(full).filter(([s])=>s!=='BIL').map(([s,w])=>[s,w/2]));
    weights.BIL=1-Object.values(weights).reduce((a,b)=>a+b,0);
  }
  const result={...target,signalDate,weights,...(allocationBreakdown?{allocationBreakdown}:{}),provisional:{frozen,halved,...(halved?{fullWeights:full}:{}),...(frozen.some(x=>x.id==='price')?{price:true}:{})}};
  result.reasons=[`${frozen.map(x=>M.describe(x)).join('；')}。${outageAction(result)}数据恢复后按真实读数重算。`,...base];
  return result;
}
