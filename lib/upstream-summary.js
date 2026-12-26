// Readable summaries of the upstream detection models for the「模型读数」section.
// Pure functions: inputs are the published upstream payloads, outputs are small JSON objects.
import '../public/custom-backtest.js';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const round=(n,d=2)=>finite(n)?Number(n.toFixed(d)):null;
function lastIndex(flags){let i=(flags?.length??0)-1;while(i>=0&&!flags[i])i--;return i;}
function ageOf(dates,date){
  if(!date)return null;
  let i=dates.length-1;while(i>=0&&dates[i]>date)i--;
  return i<0?null:dates.length-1-i;
}

/**
 * Every warning the best-weights page publishes, judged on its latest day.
 * level: 'active' (warning in force), 'watch' (part of the condition met), 'clear'.
 */
export function fitWarnings(D){
  const dates=D.series.dates,n=dates.length,flags=D.alerts.flags,last=n-1;
  const series=D.series,warnings=[];
  const event=key=>{const i=lastIndex(flags[key]);return i<0?{date:null,age:null}:{date:dates[i],age:last-i};};
  const redTemp=series.temperature_sell?.[last],redTh=D.sell_threshold??series.th_red?.[last],redAdTh=D.validity?.th_ad_now??series.th_adaptive?.[last];
  const red=event('hot'),redAd=event('hot_ad');
  const redRecent=[red,redAd].filter(e=>e.age!==null&&e.age<30).sort((a,b)=>a.age-b.age)[0];
  warnings.push({id:'red',label:'红点（离场）',
    level:redRecent?'active':finite(redTemp)&&finite(redTh)&&redTemp>=redTh?'watch':'clear',
    status:redRecent?`${redRecent===red?'实心':'空心'}红点 ${redRecent.date}，仍在 30 个交易日离场窗口内（第 ${redRecent.age+1} 日）`
      :finite(redTemp)&&finite(redTh)&&redTemp>=redTh?`红点温度 ${redTemp} 已高于门槛 ${redTh}，连续 3 日即触发`:'未触发',
    detail:`红点温度 ${round(redTemp,1)}；实心门槛 ${round(redTh,2)}，空心（自适应）门槛 ${round(redAdTh,2)}。最近实心 ${red.date??'—'}，空心 ${redAd.date??'—'}。`});
  const blueFast=D.temperature_fast??series.temperature_fast?.[last],blueTh=D.blue_threshold,vix=series.vix?.[last],vixTh=D.vix_threshold??30;
  const blue=event('cold'),blueSoft=event('cold_soft');
  const blueRecent=[blue,blueSoft].filter(e=>e.age!==null&&e.age<40).sort((a,b)=>a.age-b.age)[0];
  const blueTempOk=finite(blueFast)&&finite(blueTh)&&blueFast<blueTh,vixOk=finite(vix)&&vix>=vixTh;
  warnings.push({id:'blue',label:'蓝点（抄底）',
    level:blueRecent?'active':blueTempOk||vixOk?'watch':'clear',
    status:blueRecent?`${blueRecent===blue?'实心':'空心'}蓝点 ${blueRecent.date}，仍在 40 个交易日窗口内`
      :blueTempOk&&!vixOk?`蓝点温度 ${blueFast} 已低于门槛 ${blueTh}，等待 VIX ≥ ${vixTh}（当前 ${round(vix,2)}）`
      :vixOk&&!blueTempOk?`VIX ${round(vix,2)} ≥ ${vixTh}，蓝点温度 ${blueFast} 尚未低于 ${blueTh}`:'未触发',
    detail:`蓝点温度（当日口径）${round(blueFast,1)}，平滑 ${round(D.temperature,1)}；门槛 < ${blueTh} 且 VIX ≥ ${vixTh}。最近实心 ${blue.date??'—'}，空心 ${blueSoft.date??'—'}。`});
  // 黄点 = 趋势下跌预警：TDC>70 连 3 日 + 纳指距 52 周高点回落 6%~13% + 探测器武装。
  const tdc=series.tdc?.[last],yellowIdx=lastIndex(flags.tdc);
  const ndx=series.ndx,hi=Math.max(...ndx.slice(Math.max(0,n-252)).filter(finite)),dd=finite(ndx[last])?ndx[last]/hi-1:null;
  const tdcHigh=finite(tdc)&&tdc>70;
  const ddText=!finite(dd)?'纳指回落幅度缺失':dd>-.06?`纳指距 52 周高点仅 ${(dd*100).toFixed(1)}%，未到 6%`:dd<-.13?`纳指已回落 ${(-dd*100).toFixed(1)}%，超过 13%，本轮不再报黄点`:`纳指回落 ${(-dd*100).toFixed(1)}%，在 6%~13% 区间`;
  warnings.push({id:'yellow',label:'黄点（趋势下跌）',
    level:flags.tdc[last]?'active':tdcHigh?'watch':'clear',
    status:flags.tdc[last]?'今日触发黄点':tdcHigh?`TDC ${tdc} 高于 70；${ddText}`:'未触发',
    detail:`TDC ${round(tdc,1)}；纳指距 52 周高点 ${finite(dd)?(dd*100).toFixed(1)+'%':'—'}。触发需 TDC > 70 连续 3 日、回落 6%~13% 且探测器武装（同一轮只报一次）。最近黄点 ${yellowIdx<0?'—':dates[yellowIdx]}。`});
  const retest=D.validity?.retest;
  if(retest){
    const current=retest.current||[];
    warnings.push({id:'retest',label:'二次顶观察期',level:current.length?'active':'clear',
      status:current.length?current.map(r=>`参考顶 ${r.top}，${r.entry} 进入观察${r.trigger?'，'+r.trigger+' 已跌破 '+retest.ma+' 日线':''}`).join('；'):'未在观察期',
      detail:retest.latest?`最近一轮：参考顶 ${retest.latest.top}，进入 ${retest.latest.entry}${retest.latest.trigger?'，触发 '+retest.latest.trigger:''}${retest.latest.end?'，'+retest.latest.end+' '+(retest.latest.reason||'结束'):''}。`:'尚无符合规则的观察期。'});
  }
  if(D.macro)warnings.push({id:'repricing',label:'实际利率重估期',level:D.macro.repricing?'active':'clear',
    status:D.macro.repricing?'处于重估期，蓝点降级为空心':'不在重估期，蓝点按实心计',
    detail:`10年期实际利率 ${round(D.macro.real_rate)}%（6个月 ${D.macro.chg>=0?'+':''}${round(D.macro.chg)}pp，速度分位 ${round(D.macro.pct,0)}，水位分位 ${round(D.macro.lvl_pct,0)}）。`});
  if(D.bear)warnings.push({id:'trend',label:'纳指下行趋势',level:D.bear.now?'active':'clear',
    status:D.bear.now?`纳指位于下行的 ${D.bear.ma} 日均线之下`:`纳指未跌破下行的 ${D.bear.ma} 日均线`,detail:'仅作事实陈述，不单独产生信号。'});
  return {asOf:D.as_of,regime:D.regime??null,blueTemperature:round(blueFast,1),blueTemperatureSmoothed:round(D.temperature,1),
    blueThreshold:blueTh??null,vix:round(vix,2),vixThreshold:vixTh,redThreshold:round(redTh,2),redAdaptiveThreshold:round(redAdTh,2),warnings};
}

/** BB OAS reading as published on the CCC page (ALL.bb). */
export function bbReading(bb){
  const cur=bb?.cur;
  if(!cur||!finite(cur.s))return null;
  const falling=finite(cur.ma10)&&finite(cur.prev_ma10)&&cur.s<cur.ma10&&cur.ma10<cur.prev_ma10;
  return {date:cur.date,spread:cur.s,ma200:round(cur.ma200,3),ma10:round(cur.ma10,3),prevMa10:round(cur.prev_ma10,3),prevDate:cur.prev_date??null,
    above200:finite(cur.ma200)?cur.s>cur.ma200:null,falling,confirmation:cur.confirmation??null,stressCap:cur.stress_cap??null};
}

function parseCSV(text){
  const lines=text.trim().split(/\r?\n/),head=lines.shift().split(',');
  return lines.map(line=>{const cells=line.split(',');return Object.fromEntries(head.map((h,i)=>[h,cells[i]??'']));});
}

/**
 * GFSI 顶底：最近的底和顶、各自是否还在持仓窗口内，以及两边条件现在的读数。
 * status 是 GFSI 仓库的 status.json；dates 是用来数天数的 NYSE 交易日；windows 是登记规则的天数。
 */
export function gfsiSummary(dailyCSV,signalsCSV,status,signals,dates,{bottom:windowDays=53,top:topDays=14}={}){
  const daily=parseCSV(dailyCSV).filter(r=>r.pct3y!==''&&Number(r.mkt)>0),row=daily.at(-1),prev=daily.at(-21);
  const last=list=>Object.keys(list||{}).sort().at(-1)??null;
  // 再报底让抄底窗口从当天重新起算，和引擎一致，所以算最近的底。
  const lastSignal=last(signals?.events),lastRepeat=last(signals?.restarts),lastTop=last(signals?.tops);
  const lastBottom=[lastSignal,lastRepeat].filter(Boolean).sort().at(-1)??null,bottomAge=ageOf(dates,lastBottom),topAge=ageOf(dates,lastTop);
  const why=lastTop?parseCSV(signalsCSV).find(r=>r.date===lastTop&&r.kind==='顶部预警')?.why??null:null;
  const b=status?.bottom,t=status?.top;
  return {date:row.date,gfsi:Number(row.gfsi),pct3y:Number(row.pct3y),pct3yPrev20:prev?Number(prev.pct3y):null,
    lastBottom,bottomAge,bottomRepeat:lastBottom!==null&&lastBottom===lastRepeat&&lastBottom!==lastSignal,lastSignal,bottomActive:bottomAge!==null&&bottomAge<windowDays,windowDays,
    lastTop:lastTop?{date:lastTop,age:topAge,why}:null,topActive:topAge!==null&&topAge<topDays,topDays,
    votes:b?.votes??null,high10:b?.high10??null,r20:b?.r20??null,weak:t?.breadth?.weak??null,qqqDrawdown:t?.breadth?.qqq_dd??null,fragility:t?.rate?.fragility??null,yield63:t?.rate?.y2_63??null,
    through:signals?.through??row.date,sourceRevision:signals?.sourceRevision??null};
}

/** VIX term-structure reversal (vix反转) events published by best-weights. */
export function vixSummary(release,dates,windowDays=34){
  const events=Object.entries(release?.events||{}).sort(([a],[b])=>a<b?-1:1);
  const [date,info]=events.at(-1)??[null,null],age=ageOf(dates,date);
  return {through:release?.through??null,lastEvent:date,blueDate:info?.blue_date??null,wait:info?.wait??null,s41:info?.s41??null,
    age,active:age!==null&&age<windowDays,windowDays,count:events.length,
    recent:events.slice(-3).reverse().map(([d,e])=>({date:d,blueDate:e.blue_date,wait:e.wait}))};
}

/** Earnings-revision readings: 加速灯, 财报季灯 and the zero point (下修速度见顶). */
export function revisionSummary(asset,dates,windowDays=63){
  const weekly=asset?.weekly||[],row=[...weekly].reverse().find(r=>r[1]!==null||r[2]!==null);
  const events=asset?.events||[],lastEvent=events.at(-1)??null;
  // The pause starts on the first trading day after the report.
  let start=null;if(lastEvent){const i=dates.findIndex(d=>d>lastEvent);start=i<0?null:dates.length-1-i;}
  // 加速灯直接用引擎的判断：lit 是每期周报的次日，on 是最新交易日或最新周报的次日（停更超过 5 周会熄）。
  const nextDay=d=>new Date(Date.parse(d)+864e5).toISOString().slice(0,10);
  const light=days=>globalThis.CustomBacktest.withRevisionInputs({dates:days},{rules:[{id:'rev_accel',action:'long'}]},asset).revisionAccel.map(Boolean);
  const lit=weekly.length?light(weekly.map(r=>nextDay(r[0]))):[],on=weekly.length>0&&light([[dates.at(-1)??'',nextDay(weekly.at(-1)[0])].sort().at(-1)])[0];
  const accel={on,since:on?weekly[lit.lastIndexOf(false)+1][0]:null,last:!on&&lit.includes(true)?weekly[lit.lastIndexOf(true)][0]:null};
  // 财报季灯按月：最新交易日所在的月份，连同已经定下来的后面几个月。
  const months=(asset?.season?.rows??[]).filter(([month])=>month>=(dates.at(-1)??'9999').slice(0,7)).map(([month,lit,forecast,sum])=>({month,on:lit===1,forecast,sum}));
  const season=months[0]?.month===dates.at(-1)?.slice(0,7)?{...months[0],next:months.slice(1)}:null;
  return {through:asset?.through??null,date:row?.[0]??null,x13:row?.[1]??null,a8:row?.[2]??null,
    accel,...(season?{season}:{}),lastEvent,active:start!==null&&start<windowDays,windowDays,
    watch:finite(row?.[1])&&row[1]<0&&finite(row?.[2])&&row[2]<0};
}
