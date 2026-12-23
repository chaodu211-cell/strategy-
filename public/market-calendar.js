/** 美股交易日历与数据日期检查。网页、日更脚本和收盘前看守共用这一份。 */
(function(root){
  'use strict';
  const DAY=86400000,HOUR=3600000,iso=ms=>new Date(ms).toISOString().slice(0,10),utc=(y,m,d)=>Date.UTC(y,m-1,d);
  const shift=(date,n)=>iso(Date.parse(date)+n*DAY),weekday=date=>new Date(date).getUTCDay();
  const nth=(y,m,w,n)=>{const first=new Date(utc(y,m,1)).getUTCDay();return iso(utc(y,m,1+(w-first+7)%7+(n-1)*7));};
  const lastMonday=(y,m)=>{const end=utc(y,m+1,0);return iso(end-(new Date(end).getUTCDay()+6)%7*DAY);};
  function easter(y){
    const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,g=Math.floor((8*b+13)/25),h=(19*a+b-d-g+15)%30;
    const i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114;
    return iso(utc(y,Math.floor(n/31),n%31+1));
  }
  // 规则之外的临时休市（悼念日、飓风）。以后若有新的临时休市，加在这里。
  const SPECIAL=['2007-01-02','2012-10-29','2012-10-30','2018-12-05','2025-01-09'],years=new Map();
  function holidays(y){
    if(years.has(y))return years.get(y);
    const observed=(m,d)=>{const day=iso(utc(y,m,d)),w=weekday(day);return w===6?shift(day,-1):w===0?shift(day,1):day;};
    const set=new Set([nth(y,1,1,3),nth(y,2,1,3),shift(easter(y),-2),lastMonday(y,5),observed(7,4),nth(y,9,1,1),nth(y,11,4,4),observed(12,25),...SPECIAL]);
    if(weekday(iso(utc(y,1,1)))!==6)set.add(observed(1,1));   // 元旦落在周六不补休
    if(y>=2022)set.add(observed(6,19));
    years.set(y,set);return set;
  }
  const isSession=date=>![0,6].includes(weekday(date))&&!holidays(Number(date.slice(0,4))).has(date);
  function isEarlyClose(date){
    const y=Number(date.slice(0,4)),md=date.slice(5);
    return isSession(date)&&(date===shift(nth(y,11,4,4),1)||md==='12-24'||md==='07-03');
  }
  // 纽约夏令时：3 月第二个周日至 11 月第一个周日。
  const offset=date=>{const y=Number(date.slice(0,4));return date>=nth(y,3,0,2)&&date<nth(y,11,0,1)?4:5;};
  const closeMs=date=>Date.parse(date)+((isEarlyClose(date)?13:16)+offset(date))*HOUR;
  const closeAt=date=>`${date}T${isEarlyClose(date)?13:16}:00:00-0${offset(date)}:00`;
  const next=date=>{do date=shift(date,1);while(!isSession(date));return date;};
  function lastClosed(now){let date=iso(now);while(!isSession(date)||closeMs(date)>now)date=shift(date,-1);return date;}
  function sessionsAfter(from,through){let n=0;for(let d=from;d<through;){d=next(d);if(d<=through)n++;}return n;}

  // 信号日 S 的目标要在下一交易日收盘前用上，所以每项数据最迟应在那次收盘前 3 小时覆盖到 S。
  const WINDOW_HOURS=3,HALVE_AFTER=5;
  const SOURCES=Object.freeze({price:'ETF 收盘价',fit:'最优拟合',vix:'vix反转',gfsi:'GFSI',credit:'CCC 利差',river:'16 套信号'});
  function moment(now){
    const signalDate=lastClosed(now),tradeDate=next(signalDate),deadline=closeMs(tradeDate);
    return {signalDate,tradeDate,deadline,inWindow:now>=deadline-WINDOW_HOURS*HOUR,earlyClose:isEarlyClose(tradeDate)};
  }
  /** CCC 的读数当日算不出来，信号日 D 用的是前一交易日的读数。 */
  const creditThrough=observationDate=>observationDate?next(observationDate):null;
  function check(coverage,now=Date.now(),checkedAt=null){
    const at=moment(now),state=missing=>missing===0?'ok':missing===1&&!at.inWindow?'waiting':'stale';
    const items=Object.entries(SOURCES).filter(([id])=>coverage?.[id]!==undefined).map(([id,name])=>{
      const through=coverage[id],missing=through?sessionsAfter(through,at.signalDate):null;
      return {id,name,through,missing,state:missing===null?'stale':state(missing),...(id==='credit'?{observed:coverage.creditObserved??null}:{})};
    });
    // 日更任务自己停了，也是断更。
    if(checkedAt){
      const through=lastClosed(Date.parse(checkedAt)),missing=sessionsAfter(through,at.signalDate);
      items.push({id:'job',name:'每日更新任务',through:checkedAt.slice(0,10),missing,state:state(missing)});
    }
    // 日更任务自己停了，各项日期自然都旧，只报任务；16 套信号由前几项算出，上游已断更时不重复报。
    const broken=items.filter(x=>x.state==='stale'),stale=broken.some(x=>x.id==='job')?broken.filter(x=>x.id==='job'):broken.some(x=>x.id!=='river')?broken.filter(x=>x.id!=='river'):broken;
    const waiting=items.filter(x=>x.state==='waiting');
    return {...at,items,stale,waiting,state:stale.length?'stale':waiting.length?'waiting':'ok'};
  }
  const spaced=name=>/[A-Za-z0-9]$/.test(name)?name+' ':name;
  const describe=x=>x.id==='job'?`每日更新任务自 ${x.through} 后没有再运行`:
    x.missing===null?`${spaced(x.name)}没有可用数据`:`${spaced(x.name)}断更：${x.id==='credit'&&x.observed?`最后读数 ${x.observed}`:`停在 ${x.through}`}，缺 ${x.missing} 个信号日`;
  root.MarketCalendar=Object.freeze({isSession,isEarlyClose,closeAt,closeMs,next,lastClosed,sessionsAfter,moment,creditThrough,check,describe,SOURCES,WINDOW_HOURS,HALVE_AFTER});
})(typeof globalThis!=='undefined'?globalThis:window);
