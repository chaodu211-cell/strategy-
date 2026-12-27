/* Causal, deterministic custom rules. All inputs are from the frozen research panel. */
(function(root){
  'use strict';
  const RULES=Object.freeze([
    {id:'red',label:'实心红点',group:'最优拟合',days:30,priority:80,action:'flat',value:0},
    {id:'red_ad',label:'空心红点',group:'最优拟合',days:30,priority:75,action:'flat',value:0},
    {id:'blue',label:'实心蓝点',group:'最优拟合',days:40,priority:95,action:'blue_ladder',value:1,steps:10,canExitOnWarning:true},
    {id:'blue_soft',label:'空心蓝点',group:'最优拟合',days:20,priority:20,action:'ignore',value:1},
    {id:'yellow',label:'黄点预警',group:'最优拟合',conditional:true,priority:90,action:'flat',value:0},
    {id:'ccc_top',label:'CCC 见顶预警',group:'CCC 利差',days:63,priority:60,action:'scale',value:.5},
    {id:'ccc_bot',label:'CCC 见底预警',group:'CCC 利差',days:20,priority:40,action:'ignore',value:1},
    {id:'ccc_stress',label:'信用压力（分位≥95）',group:'CCC 利差',state:true,days:1,priority:70,action:'scale',value:.5},
    {id:'ccc_above',label:'利差高于200日线',group:'CCC 利差',state:true,days:1,priority:50,action:'scale',value:.5},
    // Published event series follow the existing nine signal-mask positions.
    {id:'triangle',label:'vix反转',group:'最优拟合',days:10,priority:85,action:'scale',value:1,canExitOnWarning:true},
    {id:'gfsi',label:'GFSI',group:'GFSI 模型',days:10,priority:85,action:'ignore',value:1,canExitOnWarning:true},
    // 宽度背离（最优拟合 2026-12-18 加）：纳指在一年高点 2% 以内、多数成分股掉队。事件序列，默认不响应。
    {id:'breadth',label:'宽度背离',group:'最优拟合',days:30,priority:99,action:'ignore',value:1},
    // GFSI 顶（GFSI 仓库 2026-12-25 起发布）：宽度背离或利率急升。每个亮灯日重新起算，默认不响应。
    {id:'gfsi_top',label:'GFSI 顶',group:'GFSI 模型',days:14,priority:93,action:'ignore',value:1},
    // 加速灯（盈利修正仓库的周报）：13 周纯修正与 8 周二阶导都大于 0。状态型，周报日之后第一个交易日起生效，默认不响应。
    {id:'rev_accel',label:'加速灯',group:'盈利修正',state:true,days:1,priority:65,action:'ignore',value:4},
    // 财报季灯（盈利修正仓库，按月亮灭）：灯灭、而当天按其他规则已经空仓时，把空仓换成做空纳指。有仓位的日子不动，所以不参与优先级比较。默认不响应。
    {id:'season',label:'财报季灯',group:'盈利修正',state:true,flatOnly:true,days:1,priority:1,action:'ignore',value:.5},
    // 受伤做空（盈利修正仓库的财报季灯，加上是谁清的仓）：灯灭、而当天的空仓不是红点清出来的，把空仓换成做空纳指。红点是高位过热，市场没有受伤，红点清的仓不动。和财报季灯一起启用时，这些日子用这条的倍数。默认不响应。
    {id:'season_hurt',label:'受伤做空',group:'盈利修正',state:true,flatOnly:true,days:1,priority:2,action:'ignore',value:.75},
  ].map(Object.freeze));
  const ACTIONS=Object.freeze({ignore:'不响应',flat:'清仓至 BIL',long:'指定多头敞口',short:'指定纳指空头',scale:'常态敞口 × 乘数',blue_ladder:'蓝点分批建仓'});
  const copy=x=>JSON.parse(JSON.stringify(x));
  const sum=a=>a.reduce((s,x)=>s+x,0);
  const number=x=>Number.isFinite(x)?Number(x.toFixed(6)).toString():'—';
  const FINANCING_RATE=.05;
  const DATE=/^\d{4}-\d{2}-\d{2}$/;
  const TRIANGLE_INDEX=9, GFSI_INDEX=10, BLUE_INDEX=2;
  const TRIANGLE=RULES[TRIANGLE_INDEX], GFSI=RULES[GFSI_INDEX];
  const BREADTH_INDEX=11, BREADTH=RULES[BREADTH_INDEX], GFSI_TOP=RULES[12], REV_ACCEL=RULES[13], SEASON_INDEX=14, SEASON=RULES[SEASON_INDEX], SEASON_HURT_INDEX=15, SEASON_HURT=RULES[SEASON_HURT_INDEX];
  // 只在空仓日起作用的两条做空规则，都看财报季灯：不参与优先级比较，只能做空或不响应。
  const isFlatOnly=id=>id===SEASON.id||id===SEASON_HURT.id;
  // 因为过热而清仓的规则。它们清的仓不算受伤。
  const OVERHEAT_IDS=new Set(['red','red_ad']);
  const isBottomRule=id=>id===TRIANGLE.id||id===GFSI.id;
  // Rules read from a published event series rather than the nine signal-mask bits.
  const isEventRule=id=>isBottomRule(id)||[BREADTH.id,GFSI_TOP.id,REV_ACCEL.id,SEASON.id,SEASON_HURT.id].includes(id);
  const WARNING_EXIT_LABEL='任何预警退出';
  const WARNING_EXIT_IDS=new Set(['red','red_ad','yellow','ccc_top','ccc_stress','ccc_above']);
  const LEGACY_TRIANGLE={...TRIANGLE,action:'ignore'};
  const isBottomFishing=rule=>isBottomRule(rule?.id)&&rule.action==='scale';
  const isAttack=rule=>rule?.id===REV_ACCEL.id&&rule.action==='long';
  const canFinance=rule=>rule?.action==='blue_ladder'||isBottomFishing(rule)||isAttack(rule);
  const limitRuleExposure=(rule,exposure)=>canFinance(rule)?exposure:Math.max(-3,Math.min(3,exposure));
  const actionLabel=(id,action)=>isBottomFishing({id,action})?'抄底仓位（常态底层 n 倍）':ACTIONS[action];
  const ruleValueMax=(id,action)=>(isBottomRule(id)&&['scale','flat','ignore'].includes(action))||(id===REV_ACCEL.id&&action!=='scale')?10:3;
  const usesTriangle=cfg=>cfg.rules?.some(r=>r.id===TRIANGLE.id&&r.action!=='ignore')===true;
  // 底和顶在同一份 GFSI 信号里，用到哪一种都要等它覆盖。
  const usesGfsiTop=cfg=>cfg.rules?.some(r=>r.id===GFSI_TOP.id&&r.action!=='ignore')===true;
  const usesGfsi=cfg=>usesGfsiTop(cfg)||cfg.rules?.some(r=>r.id===GFSI.id&&r.action!=='ignore')===true;
  const usesBreadth=cfg=>cfg.rules?.some(r=>r.id===BREADTH.id&&r.action!=='ignore')===true;
  const usesRevisionAccel=cfg=>cfg.rules?.some(r=>r.id===REV_ACCEL.id&&r.action!=='ignore')===true;
  const usesSeason=cfg=>cfg.rules?.some(r=>isFlatOnly(r.id)&&r.action!=='ignore')===true;
  // 这条规则能选的操作：只在空仓日起作用的，只能做空或不响应。
  const actionsFor=id=>Object.keys(ACTIONS).filter(key=>isFlatOnly(id)?['ignore','short'].includes(key):key!=='blue_ladder'||id==='blue');
  const usesBb=cfg=>cfg.cccAboveBbConfirmEnabled===true||cfg.cccStressBbReleaseEnabled===true;
  const usesRevisionZero=cfg=>(cfg.bearGateEnabled===undefined?cfg.bear200Enabled:cfg.bearGateEnabled)===true&&cfg.revisionZeroGateReleaseEnabled===true;
  const REVISION_ZERO_DAYS=63;
  function revisionZeroEvents(weekly){
    if(!Array.isArray(weekly)||!weekly.length)throw new Error('缺少盈利修正周度数据。');
    const events=[];
    let prev=0,last='';
    for(const row of weekly){
      if(!Array.isArray(row)||row.length!==4)throw new Error('盈利修正周度数据格式无效。');
      const [date,x13,a8,spliced]=row,day=new Date(date+'T00:00:00Z');
      if(!DATE.test(date)||date<=last||day.getUTCDay()!==5||day.toISOString().slice(0,10)!==date||
         !(x13===null||Number.isFinite(x13))||!(a8===null||Number.isFinite(a8))||![0,1].includes(spliced)){
        throw new Error('盈利修正周度读数无效 '+date);
      }
      const sign=a8==null?0:Math.sign(a8);
      if(sign>0&&prev<0&&x13!=null&&x13<0)events.push(date);
      if(sign!==0)prev=sign;
      last=date;
    }
    return events;
  }
  // 盈利修正仓库（revision-zero.json）的四种用法：零点后暂停熊市闸门、加速灯、财报季灯、受伤做空（和财报季灯看同一盏灯）。
  function withRevisionInputs(data,config,asset){
    const zero=usesRevisionZero(config),accel=usesRevisionAccel(config),season=usesSeason(config);
    if(!zero&&!accel&&!season)return data;
    const events=revisionZeroEvents(asset?.weekly),{weekly,commitSHA,htmlSHA256,through}=asset;
    return {...data,...(zero?{revisionZeroWindows:revisionZeroWindows(data.dates,events)}:{}),...(accel?{revisionAccel:revisionAccelStates(data.dates,weekly)}:{}),
      ...(season?{season:seasonStates(data.dates,asset.season)}:{}),revisionZeroSource:{commitSHA,htmlSHA256,through}};
  }
  // 财报季灯：每行 [月份, 亮 1 / 灭 0, 预测月收益 %, 最近四个财报月标普涨跌之和 %, 标准分]，月份连续。
  // 信号日在哪个月就用哪一行；灯提前就定好了，月中不会变。没有那个月的行按没有读数，不做空。
  function seasonRows(season){
    const rows=season?.rows;
    if(!Array.isArray(rows)||!rows.length)throw new Error('缺少财报季灯数据。');
    let previous=null;
    for(const row of rows){
      const [month,on,...values]=Array.isArray(row)?row:[],index=/^\d{4}-(0[1-9]|1[0-2])$/.test(month)?Number(month.slice(0,4))*12+Number(month.slice(5)):null;
      if(index===null||(previous!==null&&index!==previous+1)||![0,1].includes(on)||values.length!==3||!values.every(Number.isFinite))throw new Error('财报季灯读数无效 '+month);
      previous=index;
    }
    return rows;
  }
  function seasonStates(dates,season){
    const rows=new Map(seasonRows(season).map(([month,on,forecast,x,z])=>[month,{month,on:on===1,forecast,x,z}]));
    return dates.map(date=>rows.get(date.slice(0,7))??null);
  }
  const isSeasonMonth=month=>['01','04','07','10'].includes(month.slice(5));
  const seasonReading=({month,on,forecast,x})=>`财报季灯 ${month} ${on?'亮':'灭'}：最近四个财报月标普合计 ${x>=0?'+':''}${number(x)}%，${isSeasonMonth(month)?'本月是财报月，涨多了容易落空':'本月不是财报月，顺着走'}，预测月收益 ${forecast>=0?'+':''}${number(forecast)}%，${on?'高':'低'}于长期平均`;
  function revisionZeroWindows(dates,events){
    const windows=Array(dates.length).fill(null);
    let start=0;
    for(const reportDate of events){
      while(start<dates.length&&dates[start]<=reportDate)start++;
      if(start===dates.length)break;
      const end=start+REVISION_ZERO_DAYS-1;
      const window={reportDate,signalDate:dates[start],endDate:dates[end]??null};
      // Later reports extend the window from their own signal row forward.
      windows.fill(window,start,end+1);
    }
    return windows;
  }
  // 加速灯：每个交易日看「报告日早于当日」的最近一期周报，13 周纯修正 x13 与 8 周二阶导 a8 都大于 0 就亮。
  // 那周没有新读数时沿用上一次的，最多 5 周；周报停更更久也一样熄灯。口径与盈利修正仓库的 lights.py 相同。
  const REVISION_ACCEL_CARRY=5,WEEK=7*86400000;
  function revisionAccelStates(dates,weekly){
    const last=weekly.length-1,end=Date.parse(weekly[last][0]);
    let k=-1;
    return dates.map(date=>{
      while(k<last&&weekly[k+1][0]<date)k++;
      // 最新一期之后又过了几个没有周报的周五。
      const missed=k<last?0:Math.floor((Date.parse(date)-end-86400000)/WEEK);
      const latest=column=>{for(let i=k;i>=0&&k-i+missed<=REVISION_ACCEL_CARRY;i--)if(weekly[i][column]!==null)return weekly[i][column];return null;};
      const x13=latest(1),a8=latest(2);
      return x13>0&&a8>0?{reportDate:weekly[k][0],x13,a8}:null;
    });
  }
  const revisionAccelReading=({reportDate,x13,a8})=>`周报 ${reportDate} 的 13 周纯修正 +${number(x13)}%、8 周二阶导 +${number(a8)}% 都大于 0`;
  function revisionZeroReason({reportDate,signalDate,endDate}){
    const duration=endDate?'至 '+endDate:'（自 '+signalDate+' 起含当日共 '+REVISION_ZERO_DAYS+' 个交易日）';
    return `盈利修正下修速度见顶零点（报告日 ${reportDate}），熊市闸门暂停${duration}。`;
  }
  const ABOVE_INDEX=8,ABOVE_MASK=1<<ABOVE_INDEX;
  function bbCoverageDate(data,signalEnd){
    // CCC signals use an earlier source observation than their effective trading date.
    let latest='';
    for(let i=0;i<data.dates.length&&data.dates[i]<=signalEnd;i++){
      const date=data.readings?.[i]?.[5];
      if(DATE.test(date)&&date>latest)latest=date;
    }
    return latest||signalEnd;
  }
  function withBbInputs(data,config,asset,{deferOnMissingCoverage=false}={}){
    if(!usesBb(config))return data;
    const end=bbCoverageDate(data,data.signalThrough??data.meta.end);
    if(asset?.series!=='BAMLH0A1HYBB'||!DATE.test(asset.through)||asset.through<end||
       !Number.isFinite(asset.observations?.[asset.through])){
      if(deferOnMissingCoverage)return null;
      throw new Error(`BB 利差数据未覆盖 CCC 源观测日 ${end}。`);
    }
    const dates=Object.keys(asset.observations).sort();
    const values=data.dates.map((_,i)=>{
      const source=data.readings?.[i]?.[5];
      if(!DATE.test(source))return {date:null,value:null};
      let low=0,high=dates.length;
      while(low<high){
        const mid=Math.floor((low+high)/2);
        if(dates[mid]<=source)low=mid+1;else high=mid;
      }
      const date=dates[low-1],value=asset.observations[date];
      if(!Number.isFinite(value)||Date.parse(source)-Date.parse(date)>7*86400000)return {date:null,value:null};
      return {date,value};
    });
    // Windows count panel rows, including repeated ICE observations. Keep ties exact
    // at the published series' precision when adding decimal percentage values.
    function mean(t,n){
      if(t<n-1)return null;
      let total=0;
      for(let i=t-n+1;i<=t;i++){
        if(values[i].value===null)return null;
        total+=values[i].value;
      }
      return Number((total/n).toFixed(12));
    }
    const short=values.map((_,t)=>mean(t,10));
    const bbReadings=values.map(({date,value},t)=>{
      const ma200=mean(t,200),ma10=short[t],prior=short[t-3];
      return {date,value,ma200,ma10,confirmed:ma200===null||value>ma200,
        falling:ma10!==null&&Number.isFinite(prior)&&value<ma10&&ma10<prior};
    });
    return {...data,bbReadings,bbThrough:asset.through,bbCSVHash:asset.csvSHA256};
  }
  // 多套平均（Exeter-River）：16 套信号参数各算一个目标，等权平均后乘仓位系数。策略规则只有一份，
  // 每套只换信号。掩码第 0–8 位与 signals 同序，9 = vix反转，10 = 各套按旧规则自算的 GFSI 底部（lib/river-signals.js）。
  // ensemble.gfsi 为 'published' 时不用第 10 位，16 套都用 GFSI 仓库发布的底；GFSI 顶一律用发布的。
  const RIVER={id:'river-16',count:16};
  const usesEnsemble=cfg=>cfg.ensemble!==undefined;
  function hasEnsembleCoverage(asset,end){
    return asset?.id===RIVER.id&&DATE.test(asset.through||'')&&asset.through>=end&&Array.isArray(asset.dates)&&
      asset.codes?.length===asset.dates.length&&asset.codes.every(row=>row.length===RIVER.count);
  }
  function withEnsembleInputs(data,config,asset){
    if(!usesEnsemble(config))return data;
    if(!hasEnsembleCoverage(asset,data.signalThrough??data.meta.end))throw new Error('16 套信号未覆盖所需日期 '+(data.signalThrough??data.meta.end)+'。');
    const rows=new Map(asset.dates.map((date,i)=>[date,asset.codes[i]]));
    const ensembleMembers=Array.from({length:RIVER.count},(_,m)=>{
      const signals=[],triangle={},gfsi={};
      for(const date of data.dates){
        const code=rows.get(date)?.[m]??0;
        signals.push(code&511);
        if(code&512)triangle[date]=true;
        if(code&1024)gfsi[date]=true;
      }
      return {signals,vixTermRelease:{through:asset.through,events:triangle},...(config.ensemble.gfsi==='published'?{}:{gfsiSignals:{through:asset.through,events:gfsi,restarts:{},...(data.gfsiSignals?.tops?{tops:data.gfsiSignals.tops}:{})}})};
    });
    return {...data,ensembleMembers};
  }
  // What decided each member's target, compact, so two days can be compared set by set (StrategyCopy.causes).
  // rule/date: winning rule and its signal day; gate: multiplier when applied; cap: volatility cap when applied.
  function memberFacts(x){
    const c=x.cccStressBlueLimit,g=x.bearGate,y=x.yellowLock;
    return {x:x.exposure,rule:x.winner,...(x.flatRule!==undefined?{flat:x.flatRule}:{}),...(x.winnerDate?{date:x.winnerDate}:{}),active:x.activeRules,
      ...(g?.applied?{gate:g.multiplier}:{}),...(c?.applied?{cap:c.gfsiAbove?'above':'stress'}:{}),...(c?.released?{released:true}:{}),
      ...(x.limited?{limit:c?.originalExposure??x.exposure}:{}),...(x.blueLadder?.selected?{blue:x.blueLadder.count}:{}),...(x.creditStack?.selected?{stack:x.creditStack.creditRule}:{}),
      ...(y?.releaseReason?{unlock:[y.releaseDate,y.releaseReason]}:{})};
  }
  // Readings every member shares on this signal day. Percentile and 200-day line are the upstream's own definition.
  function sharedFacts(data,t,x){
    const r=data.readings?.[t],c=x.cccStressBlueLimit,g=x.bearGate,round=v=>Number.isFinite(v)?Number(v.toFixed(4)):null;
    return {asset:x.selection,vol:round(c?.volatility),cap:round(c?.cap),aboveMa10:c?.qqqAboveMa10??null,spread:round(r?.[2]),ma200:round(r?.[3]),percentile:round(r?.[4]),
      ...(x.bb?{bb:round(x.bb.value),bbMa10:round(x.bb.ma10),bbFalling:x.bb.falling,bbConfirmed:x.bb.confirmed}:{}),
      ...(data.revisionAccel?{accel:data.revisionAccel[t]}:{}),
      ...(data.season?.[t]?{season:{month:data.season[t].month,on:data.season[t].on}}:{}),
      ...(g?{gate:round(g.multiplier),gateOff:!!g.revZeroOff,...(g.families?{votes:Object.fromEntries(Object.entries(g.families).map(([k,f])=>[k,f.bullish+'/'+f.total]))}:{})}:{})};
  }
  // 灯灭的日子，16 套里空仓的各套怎么处理。
  function seasonSplit(list,cfg){
    const rule=cfg.rules[SEASON_INDEX],hurtRule=cfg.rules[SEASON_HURT_INDEX],count=test=>list.filter(test).length;
    const short=(n,r)=>`${n} 套改为做空纳指 ${number(r.value)}×`,shorts=count(x=>x.winner===SEASON.id);
    if(hurtRule.action==='ignore')return shorts?`空仓的 ${short(shorts,rule)}。`:'没有空仓的套，不做空。';
    const hurt=count(x=>x.winner===SEASON_HURT.id),kept=count(x=>x.exposure===0&&OVERHEAT_IDS.has(x.winner));
    return [hurt&&`不是红点清仓的 ${short(hurt,hurtRule)}`,shorts&&`红点清仓的 ${short(shorts,rule)}`,kept&&`红点清仓的 ${kept} 套不做空`].filter(Boolean).join('，')+(hurt||shorts||kept?'。':'没有要做空的套。');
  }
  function averageTarget(data,cfg,t,list){
    const {scale}=cfg.ensemble,bil=data.symbols.findIndex(s=>s.symbol==='BIL'),n=list.length;
    const weights=data.symbols.map((_,j)=>j===bil?0:scale*sum(list.map(x=>x.weights[j]))/n);
    weights[bil]=1-sum(weights);
    const mean=sum(list.map(x=>x.exposure))/n,exposure=scale*mean;
    const groups=[];
    list.forEach((x,m)=>{
      const match=groups.find(g=>g.state===x.state&&Math.abs(g.exposure-x.exposure)<1e-9);
      if(match)match.members.push(m+1);else groups.push({state:x.state,exposure:x.exposure,members:[m+1]});
    });
    groups.sort((a,b)=>b.exposure-a.exposure||b.members.length-a.members.length);
    const [first]=list,x2=v=>Number(v.toFixed(2))+'×';
    const reasons=[`16 套参数平均：16 套信号参数各按同一份规则算出目标，等权平均 ${x2(mean)}，乘仓位系数 ${scale} 后目标 ${x2(exposure)} 底层敞口，其余持有 BIL。`,
      `各套目标：${groups.map(g=>`${g.members.length} 套 ${x2(g.exposure)}（${g.state}）`).join('；')}。`];
    if(first.momentum)reasons.push(first.momentum.reason);
    if(data.revisionAccel?.[t])reasons.push(`加速灯亮：${revisionAccelReading(data.revisionAccel[t])}。按常态持有的几套目标提高到 ${number(cfg.rules.find(r=>r.id===REV_ACCEL.id).value)}×，亮灯和熄灯后次一交易日收盘都直接调到目标。`);
    if(first.bearGate)reasons.push(first.bearGate.revZeroOff?revisionZeroReason(first.bearGate.revZeroRelease):`熊市闸门乘数 ${number(first.bearGate.multiplier)}，只作用于按常态${data.revisionAccel?.[t]?'和加速灯':''}持有的几套；抄底的几套不受影响。`);
    if(first.season){
      reasons.push(`${seasonReading(first.season)}。${first.season.on?'空仓的几套不做空。':seasonSplit(list,cfg)}`);
    }
    if(first.bb)reasons.push(`BB 利差 ${number(first.bb.value)}%，200 日均线 ${number(first.bb.ma200)}%，10 日均线 ${number(first.bb.ma10)}%。各套的 CCC 高于均线信号和压力封顶按这组读数确认或解除。`);
    if(weights[bil]<-1e-9)reasons.push(`目标需融资 ${number(-weights[bil]*100)}%，年利率固定5%，按实际日历天数/365计息。`);
    return {weights,exposure,desired:exposure,selection:first.selection,momentum:first.momentum,winner:null,activeRules:[],
      state:`16 套平均 ${x2(mean)}，乘 ${scale}`,reasons,limited:list.some(x=>x.limited),synthetic:list.some(x=>x.synthetic),
      vixReversalSignalDate:null,gfsiSignalDate:null,
      bottomEntries:list.map(x=>x.vixReversalSignalDate?'vix '+x.vixReversalSignalDate:x.gfsiSignalDate?'gfsi '+x.gfsiSignalDate:x.revAccelSignalDate?'rev '+x.revAccelSignalDate:null),
      ensemble:{scale,mean,count:n,groups,members:list.map(memberFacts),shared:sharedFacts(data,t,first)}};
  }
  // Targets for rows 0..end. Rule state is carried from the first row, one memory per member.
  function targetSeries(data,cfg,end,explainLast=false){
    if(!usesEnsemble(cfg)){
      const last=RULES.map(()=>-1e9);
      return Array.from({length:end+1},(_,t)=>resolveTarget(data,cfg,t,last,explainLast&&t===end));
    }
    if(data.ensembleMembers?.length!==RIVER.count)throw new Error('缺少 16 套信号数据。');
    const members=data.ensembleMembers.map(input=>({data:{...data,...input},last:RULES.map(()=>-1e9)}));
    return Array.from({length:end+1},(_,t)=>averageTarget(data,cfg,t,members.map(m=>resolveTarget(m.data,cfg,t,m.last))));
  }
  // A new bottom-fishing entry trades even inside the rebalance band.
  const entersBottom=(target,previous)=>target.bottomEntries
    ?target.bottomEntries.some((entry,i)=>entry&&entry!==previous?.bottomEntries?.[i])
    :['vixReversalSignalDate','gfsiSignalDate','revAccelSignalDate'].some(key=>target[key]&&target[key]!==previous?.[key]);
  // 加速灯熄灭的次日也一次调到目标，否则多出来的一倍会被再平衡带留住。
  const leavesAttack=(target,previous)=>previous?.bottomEntries
    ?previous.bottomEntries.some((entry,i)=>entry?.startsWith('rev ')&&!target.bottomEntries?.[i]?.startsWith('rev '))
    :!!previous?.revAccelSignalDate&&!target.revAccelSignalDate;
  function effectiveMask(data,cfg,t){
    const raw=data.signals[t]??0;
    return cfg.cccAboveBbConfirmEnabled&&(raw&ABOVE_MASK)&&!data.bbReadings[t].confirmed?raw&~ABOVE_MASK:raw;
  }
  function bbReason(bb){
    const value=v=>v===null?'缺失':number(v)+'%';
    const confirmation=bb.ma200===null?'未就绪，按确认处理':bb.confirmed?'是':'否';
    return `BB ${value(bb.value)} · BB200 ${value(bb.ma200)} · BB10 ${value(bb.ma10)}。确认 ${confirmation}，回落 ${bb.falling?'是':'否'}。因BB未确认跳过高于线规则：${bb.aboveSkipped?'是':'否'}。因BB回落且纳指高于10日线解除封顶：${bb.capReleased?'是，保留原目标':'否'}。`;
  }
  // A repeat bottom (再报底; before 2026-12-25 the red-edge mark) (re)starts the GFSI window from that day: open, expired, or closed by a warning exit.
  function gfsiRestart(data,t){
    return Object.hasOwn(data.gfsiSignals?.restarts??{},data.dates[t]);
  }
  function hasGfsiCoverage(series,end){
    return /^[0-9a-f]{40}$/.test(series?.sourceRevision||'')&&DATE.test(series.through||'')&&series.through>=end&&
      series.events&&typeof series.events==='object'&&!Array.isArray(series.events)&&
      Object.entries(series.events).every(([day,flag])=>DATE.test(day)&&day<=series.through&&flag===true)&&
      [series.restarts,series.tops].every(list=>list===undefined||(list&&typeof list==='object'&&!Array.isArray(list)&&
      Object.entries(list).every(([day,flag])=>DATE.test(day)&&day<=series.through&&flag===true)));
  }
  // events: every lit day of the best-weights 宽度背离 flag (gate on, score >= 80 for 3 days), keyed by date.
  function hasBreadthCoverage(series,end){
    return /^[0-9a-f]{40}$/.test(series?.sourceRevision||'')&&DATE.test(series.through||'')&&series.through>=end&&
      series.events&&typeof series.events==='object'&&!Array.isArray(series.events)&&
      Object.entries(series.events).every(([day,flag])=>DATE.test(day)&&day<=series.through&&flag===true);
  }
  function hasTriangleCoverage(series,end){
    return DATE.test(series?.through||'')&&series.through>=end&&series.events&&
      typeof series.events==='object'&&!Array.isArray(series.events)&&
      Object.entries(series.events).every(([day,event])=>DATE.test(day)&&day<=series.through&&
        DATE.test(event?.blue_date||'')&&event.blue_date<day&&Number.isInteger(event.wait)&&
        event.wait>=1&&event.wait<=126&&Number.isFinite(event.s41)&&event.s41>0);
  }
  const yellowDefaults=()=>({tdcEnabled:true,tdcThreshold:60,priceEnabled:true,repairPct:3,blueEnabled:true});
  const MOMENTUM={
    lookback:126,skip:21,frequency:'monthly',buffer:0,
    weakness:{short:21,long:63,frequency:'weekly'},
    longBond:{series:'DGS30',lag:1,lookback:126,onBp:50,offBelowBp:40}
  };
  const DEFAULT_MOMENTUM_METHOD='combined';
  // Optional lookback vote: five lookbacks around 126 each compare SOXX and QQQ, the majority decides.
  const MOMENTUM_VOTE_LOOKBACKS=Object.freeze([105,116,126,137,147]);
  // Bear gate methods. A missing field keeps the original fitted-aggressive gate so
  // exported and registered settings replay unchanged; new browser defaults use the ensemble.
  const BEAR_GATE_METHODS=Object.freeze({
    ensemble:Object.freeze({label:'四类投票（E2）'}),
    ma200:Object.freeze({label:'200日线且均线下行（原拟合·进取）'})
  });
  const DEFAULT_BEAR_GATE_METHOD='ensemble';
  const ENSEMBLE=Object.freeze({trend:Object.freeze([150,200,250]),slope:Object.freeze([10,21,42]),ma:Object.freeze([150,200,250]),months:Object.freeze([8,10,12]),momentum:Object.freeze([9,12,15])});
  const MOMENTUM_METHODS=Object.freeze({
    monthly:Object.freeze({label:'月度动量',weakness:false,longBond:false}),
    relative:Object.freeze({label:'相对走弱确认',weakness:true,longBond:false}),
    bond:Object.freeze({label:'长债过滤',weakness:false,longBond:true}),
    combined:Object.freeze({label:'综合方法',weakness:true,longBond:true})
  });
  const momentumDefaults=(method=DEFAULT_MOMENTUM_METHOD)=>({...copy(MOMENTUM),method});
  function usesMomentum(cfg){
    const blue=cfg.rules[2];
    return cfg.asset==='momentum'||(blue.action==='blue_ladder'&&blue.asset==='momentum');
  }
  function usesDgs30(cfg){
    const method=cfg.momentum?.method??DEFAULT_MOMENTUM_METHOD;
    return usesMomentum(cfg)&&MOMENTUM_METHODS[method]?.longBond===true;
  }
  function defaults(){return {schemaVersion:1,name:'我的双模型策略',start:'2016-10-21',end:'2026-10-22',asset:'QQQ',bearGateEnabled:false,bearGateMethod:DEFAULT_BEAR_GATE_METHOD,revisionZeroGateReleaseEnabled:false,drawdownGateEnabled:false,cccStressBlueLimitEnabled:false,cccAboveBbConfirmEnabled:false,cccStressBbReleaseEnabled:false,gfsiAboveCapEnabled:false,blueCappedCompareEnabled:true,momentum:momentumDefaults(),baseExposure:1,allowSynthetic:false,band:.05,costMultiplier:1,financingAnnualRate:FINANCING_RATE,rules:RULES.map(r=>({id:r.id,action:r.action,value:r.value,...(r.conditional?{unlock:yellowDefaults()}:{days:r.days}),priority:r.priority,...(r.id==='ccc_top'?{stackWithCredit:true}:{}),...(r.id==='blue'?{steps:r.steps,onlyIfNotLower:true,asset:'inherit'}:{})}))};}
  function validate(input,data){
    if(!input||input.schemaVersion!==1)throw new Error('自定义设置版本无效。');
    const c=copy(input);
    if(typeof c.name!=='string'||!c.name.trim()||c.name.trim().length>40)throw new Error('策略名称请填写1–40个字符。');
    c.name=c.name.trim();c.financingAnnualRate=FINANCING_RATE;delete c.toolMode;
    c.bearGateEnabled=c.bearGateEnabled===undefined?(c.bear200Enabled===undefined?false:c.bear200Enabled):c.bearGateEnabled;
    if(typeof c.bearGateEnabled!=='boolean')throw new Error('熊市闸门开关无效。');
    if(c.revisionZeroGateReleaseEnabled===undefined)c.revisionZeroGateReleaseEnabled=false;
    if(typeof c.revisionZeroGateReleaseEnabled!=='boolean')throw new Error('盈利修正零点关闸开关无效。');
    if(c.bearGateMethod!==undefined&&(typeof c.bearGateMethod!=='string'||!Object.hasOwn(BEAR_GATE_METHODS,c.bearGateMethod)))throw new Error('熊市闸门方法无效。');
    c.cccStressBlueLimitEnabled=c.cccStressBlueLimitEnabled===undefined?false:c.cccStressBlueLimitEnabled;
    if(typeof c.cccStressBlueLimitEnabled!=='boolean')throw new Error('CCC压力位蓝点限制开关无效。');
    for(const [key,label] of [['cccAboveBbConfirmEnabled','高于200日线需BB确认'],['cccStressBbReleaseEnabled','BB回落且纳指高于10日线解除压力位限制'],['gfsiAboveCapEnabled','GFSI限高'],['blueCappedCompareEnabled','蓝点按封顶后比较']]){
      if(c[key]===undefined)c[key]=false;
      if(typeof c[key]!=='boolean')throw new Error(label+'开关无效。');
    }
    if(c.gfsiAboveCapEnabled&&!c.cccStressBlueLimitEnabled)throw new Error('GFSI限高需先开启CCC压力位蓝点限制。');
    c.drawdownGateEnabled=c.drawdownGateEnabled===undefined?false:c.drawdownGateEnabled;
    if(typeof c.drawdownGateEnabled!=='boolean')throw new Error('回撤闸开关无效。');
    delete c.bear200Enabled;
    for(const key of ['start','end'])if(!DATE.test(c[key]||'')||!Number.isFinite(Date.parse(c[key]))||new Date(c[key]+'T00:00:00Z').toISOString().slice(0,10)!==c[key])throw new Error('请选择有效的回测起止日期。');
    if(c.start>c.end||c.start<(data?.meta.start||'2007-01-03')||c.end>(data?.meta.end||'2026-10-22'))throw new Error(`回测日期须在 ${data?.meta.start||'2007-01-03'} 至 ${data?.meta.end||'2026-10-22'} 之间，且结束日不早于开始日。`);
    if(!['QQQ','SOXX','momentum'].includes(c.asset)||typeof c.allowSynthetic!=='boolean')throw new Error('常态底层设置无效。');
    const bound=(x,min,max,label,integer=false)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max||(integer&&!Number.isInteger(x)))throw new Error(`${label}须为 ${min}–${max}${integer?' 的整数':' 之间的数值'}。`);};
    bound(c.baseExposure,0,3,'常态敞口');bound(c.band,0,.25,'再平衡带');bound(c.costMultiplier,0,5,'成本倍数');
    if(!Array.isArray(c.rules)||c.rules.some(r=>!r)||new Set(c.rules.map(r=>r.id)).size!==c.rules.length||
      c.rules.some(r=>!RULES.some(known=>known.id===r.id)))throw new Error('每个预警须有且仅有一条设置。');
    c.rules=RULES.map(r=>{
      const rule=c.rules.find(x=>x.id===r.id)??(r===TRIANGLE?LEGACY_TRIANGLE:r===GFSI?GFSI:[BREADTH,GFSI_TOP,REV_ACCEL,SEASON,SEASON_HURT].includes(r)?r:null);if(!rule||!Object.hasOwn(ACTIONS,rule.action))throw new Error(`${r.label}操作无效。`);
      if(r.flatOnly&&!actionsFor(r.id).includes(rule.action))throw new Error(r.label+'只在空仓日起作用，只能做空或不响应。');
      if(rule.action==='blue_ladder'&&r.id!=='blue')throw new Error('分批建仓只适用于实心蓝点。');
      if(rule.action==='blue_ladder'){if(typeof rule.value!=='number'||!Number.isFinite(rule.value)||rule.value<0)throw new Error('蓝点 x 须为非负有限数，不设人为上限。');}
      else bound(rule.value,0,ruleValueMax(r.id,rule.action),r.label+(rule.action==='scale'?'乘数':'敞口'));
      if(!r.conditional)bound(rule.days,1,252,r.label+'持续交易日',true);bound(rule.priority,1,99,r.label+'优先级',true);
      if(rule.exitOnWarning!==undefined&&(typeof rule.exitOnWarning!=='boolean'||!r.canExitOnWarning))throw new Error(`${r.label}的预警退出设置无效。`);
      const steps=rule.steps===undefined?10:rule.steps;
      if(r.id==='blue')bound(steps,1,252,'蓝点分批数 n',true);
      const onlyIfNotLower=rule.onlyIfNotLower===undefined?true:rule.onlyIfNotLower;
      if(r.id==='blue'&&typeof onlyIfNotLower!=='boolean')throw new Error('蓝点敞口比较开关无效。');
      const stackWithCredit=rule.stackWithCredit===undefined?true:rule.stackWithCredit;
      if(r.id==='ccc_top'&&typeof stackWithCredit!=='boolean')throw new Error('CCC见顶累乘开关无效。');
      const asset=rule.asset??'inherit';
      if(r.id==='blue'&&!['inherit','momentum','QQQ','SOXX'].includes(asset))throw new Error('蓝点分批标的须为动量、QQQ、SOXX或跟随常态。');
      let unlock;
      if(r.conditional){
        if(rule.unlock!==undefined&&(!rule.unlock||typeof rule.unlock!=='object'))throw new Error('黄点解锁开关无效。');
        unlock={...yellowDefaults(),...rule.unlock};
        if(typeof unlock.tdcEnabled!=='boolean'||typeof unlock.priceEnabled!=='boolean'||typeof unlock.blueEnabled!=='boolean')throw new Error('黄点解锁开关无效。');
        bound(unlock.tdcThreshold,0,100,'黄点TDC解锁阈值');bound(unlock.repairPct,0,100,'QQQ距52周高点百分比');
        if(rule.action!=='ignore'&&!unlock.tdcEnabled&&!unlock.priceEnabled&&!unlock.blueEnabled)throw new Error('黄点至少启用一个解锁条件：TDC回落、价格修复或实心蓝点永久解锁。');
        unlock={tdcEnabled:unlock.tdcEnabled,tdcThreshold:unlock.tdcThreshold,priceEnabled:unlock.priceEnabled,repairPct:unlock.repairPct,blueEnabled:unlock.blueEnabled};
      }
      return{id:r.id,action:rule.action,value:rule.value,...(r.conditional?{unlock}:{days:rule.action==='blue_ladder'?40:rule.days}),...(rule.exitOnWarning?{exitOnWarning:true}:{}),priority:rule.priority,...(r.id==='ccc_top'?{stackWithCredit}:{}),...(r.id==='blue'?{steps,onlyIfNotLower,asset}:{})};
    });
    if(c.ensemble!==undefined){
      const {id,scale,gfsi}=c.ensemble??{};
      if(id!==RIVER.id||(gfsi!==undefined&&gfsi!=='published')||Object.keys(c.ensemble).length!==(gfsi===undefined?2:3))throw new Error('多套平均设置无效。');
      bound(scale,.05,1,'仓位系数');
      if(c.drawdownGateEnabled)throw new Error('多套平均不支持回撤闸。');
      if(data&&data.ensembleMembers?.length!==RIVER.count)throw new Error('缺少 16 套信号数据。');
    }
    const signalEnd=data?.signalThrough&&data.signalThrough<c.end?data.signalThrough:c.end;
    if(data&&usesBb(c)){
      const end=bbCoverageDate(data,signalEnd);
      if(!data.bbThrough||data.bbThrough<end||data.bbReadings?.length!==data.dates.length)
        throw new Error(`BB 利差数据未覆盖 CCC 源观测日 ${end}。`);
    }
    if(data&&usesTriangle(c)&&!hasTriangleCoverage(data.vixTermRelease,signalEnd))throw new Error('vix反转信号未覆盖所选回测结束日。');
    if(data&&usesGfsi(c)&&!hasGfsiCoverage(data.gfsiSignals,signalEnd))throw new Error('GFSI 信号未覆盖所选回测结束日。');
    if(data&&usesGfsiTop(c)&&!data.gfsiSignals.tops)throw new Error('GFSI 信号里没有顶，请刷新后重试。');
    if(data&&usesBreadth(c)&&!hasBreadthCoverage(data.breadthSignals,signalEnd))throw new Error('宽度背离信号未覆盖所选回测结束日。');
    if(data&&usesRevisionAccel(c)&&data.revisionAccel?.length!==data.dates.length)throw new Error('缺少盈利修正周度数据。');
    if(data&&usesSeason(c)&&data.season?.length!==data.dates.length)throw new Error('缺少财报季灯数据。');
    const method=c.momentum?.method;
    if(method!==undefined&&(typeof method!=='string'||!Object.hasOwn(MOMENTUM_METHODS,method)))throw new Error('动量选品方法无效。');
    const lookbackVote=c.momentum?.lookbackVote;
    if(lookbackVote!==undefined&&typeof lookbackVote!=='boolean')throw new Error('动量回看投票开关无效。');
    if(usesMomentum(c)||c.momentum===undefined||method!==undefined)c.momentum=momentumDefaults(method);
    // Omitted when off, so settings exported before this switch keep their version digest.
    if(lookbackVote===true)c.momentum.lookbackVote=true;
    return c;
  }
  function resolveTarget(data,cfg,t,last,explain=false){
    const drawdownGate=cfg.drawdownGateEnabled?advanceDrawdownGate(data,t,last):null;
    const mask=effectiveMask(data,cfg,t);
    RULES.forEach((r,i)=>{
      const eventSeries=r===TRIANGLE?data.vixTermRelease:data.gfsiSignals;
      const triggered=isBottomRule(r.id)
        ? cfg.rules[i].action!=='ignore'&&(Object.hasOwn(eventSeries?.events??{},data.dates[t])||(r===GFSI&&gfsiRestart(data,t)))
        : r===GFSI_TOP
        ? cfg.rules[i].action!=='ignore'&&Object.hasOwn(data.gfsiSignals?.tops??{},data.dates[t])
        : r===REV_ACCEL
        ? cfg.rules[i].action!=='ignore'&&!!data.revisionAccel?.[t]&&!data.revisionAccel[t-1]
        : r===BREADTH
        ? cfg.rules[i].action!=='ignore'&&Object.hasOwn(data.breadthSignals?.events??{},data.dates[t])
        : mask&(1<<i);
      if(triggered)last[i]=t;
    });
    const yellowRule=cfg.rules[4],unlock={...yellowDefaults(),...yellowRule.unlock};
    const memory=last.yellowLock||(last.yellowLock={locked:false,triggerIndex:null,releaseIndex:null,releaseReason:null});
    const tdc=data.yellowContext?.tdc?.[t],dd52=data.yellowContext?.qqqDrawdown52?.[t];
    const finite=v=>typeof v==='number'&&Number.isFinite(v);
    if(yellowRule.action==='ignore')memory.locked=false;
    else if(mask&(1<<4)){memory.locked=true;memory.triggerIndex=t;memory.releaseIndex=null;memory.releaseReason=null;}
    else if(memory.locked){
      const matched=[];
      if(unlock.blueEnabled&&(mask&(1<<2)))matched.push('出现实心蓝点，永久解除本次黄点锁定');
      if(unlock.tdcEnabled&&finite(tdc)&&tdc<unlock.tdcThreshold)matched.push(`TDC ${number(tdc)} < ${number(unlock.tdcThreshold)}`);
      if(unlock.priceEnabled&&finite(dd52)&&dd52>=-unlock.repairPct/100)matched.push(`QQQ距52周高点 ${number(dd52*100)}% ≥ -${number(unlock.repairPct)}%`);
      if(matched.length){memory.locked=false;memory.releaseIndex=t;memory.releaseReason=matched.join('；');}
    }
    const yellowLock={locked:memory.locked,triggerDate:memory.triggerIndex===null?null:data.dates[memory.triggerIndex],releaseDate:memory.releaseIndex===null?null:data.dates[memory.releaseIndex],releaseReason:memory.releaseReason,tdc:finite(tdc)?tdc:null,qqqDrawdown52:finite(dd52)?dd52:null,unlock:{...unlock}};
    const blueExit=cfg.rules[BLUE_INDEX].exitOnWarning&&cfg.rules[BLUE_INDEX].action!=='ignore';
    const bottomExits=[cfg.rules[TRIANGLE_INDEX],cfg.rules[GFSI_INDEX]].filter(rule=>rule.exitOnWarning&&rule.action!=='ignore');
    const exit=blueExit||bottomExits.length?(last.warningExit??={blueReset:-1,blueCount:0,bottom:{}}):null;
    for(const rule of bottomExits)exit.bottom[rule.id]??={reset:-1,held:false};
    let active=RULES.map((r,i)=>{
      const rule=cfg.rules[i];
      let enabled=r.flatOnly?false:r.conditional?memory.locked:r===REV_ACCEL?!!data.revisionAccel?.[t]:r.state?!!(mask&(1<<i)):t-last[i]<(rule.action==='blue_ladder'?40:rule.days);
      if(i===BLUE_INDEX&&blueExit)enabled=last[i]>exit.blueReset;
      const bottomExit=exit?.bottom[r.id];
      if(bottomExit)enabled=last[i]>bottomExit.reset&&(enabled||bottomExit.held);
      const index=r===TRIANGLE?2.5:r===GFSI?2.6:i;
      return {...rule,label:r.label,index,sourceIndex:last[i],state:!!r.state,active:enabled};
    }).filter(r=>r.active&&r.action!=='ignore').sort((a,b)=>b.priority-a.priority||a.index-b.index);
    const blueAsset=cfg.rules[2].asset??'inherit';
    const momentum=usesMomentum(cfg)?momentumChoice(data,t,last,cfg.momentum?.method,cfg.momentum?.lookbackVote===true):null;
    const defaultAsset=cfg.asset==='momentum'?momentum.selection:cfg.asset;
    let warningExit=null;
    if(exit){
      const previousMask=effectiveMask(data,cfg,t-1);
      const warnings=RULES.filter((r,i)=>WARNING_EXIT_IDS.has(r.id)&&(mask&(1<<i))&&(!r.state||!(previousMask&(1<<i))));
      if(warnings.length){
        const stopped=[];
        if(blueExit){
          if(active.some(rule=>rule.id==='blue'))stopped.push('blue');
          exit.blueReset=t;
          exit.blueCount=0;
        }
        for(const {id} of bottomExits){
          const rule=active.find(candidate=>candidate.id===id), memory=exit.bottom[id];
          const opening=rule&&(!isBottomFishing(rule)||(!drawdownGate?.active&&
            (!cfg.cccStressBlueLimitEnabled||stressBlueLimit(data,cfg,t,defaultAsset,rule.value).exposure===rule.value)));
          if(memory.held||opening){
            stopped.push(id);
            memory.held=false;
            memory.reset=t;
          }
        }
        if(stopped.length){
          const labels=stopped.map(id=>RULES.find(r=>r.id===id).label).join('、');
          warningExit={rules:stopped,reason:`${WARNING_EXIT_LABEL}：${warnings.map(r=>r.label).join('、')}触发，结束${labels}仓位，按当日有效防守规则或常态调仓。`};
          const legacyExit=stopped.includes('blue')||stopped.includes(TRIANGLE.id);
          active=active.filter(rule=>!stopped.includes(rule.id)&&
            !(legacyExit&&(rule.id==='blue'||rule.id===TRIANGLE.id)));
        }
      }else if(blueExit&&(mask&(1<<BLUE_INDEX)))exit.blueCount++;
    }
    let desired=cfg.baseExposure,selection=defaultAsset,blueLadder=null;
    const ladder=active.find(r=>r.action==='blue_ladder');
    const ladderAsset=blueAsset==='inherit'?defaultAsset:blueAsset==='momentum'?(momentum?.selection??defaultAsset):blueAsset;
    if(ladder){
      const start=blueExit?exit.blueReset+1:Math.max(0,t-39);
      let count=blueExit?exit.blueCount:0;
      if(!blueExit)for(let i=start;i<=t;i++)if(data.signals[i]&(1<<BLUE_INDEX))count++;
      blueLadder={asset:ladderAsset,assetMode:blueAsset,count,steps:ladder.steps??10,cap:ladder.value,target:ladder.value*Math.min(1,count/(ladder.steps??10)),windowStart:data.dates[start],windowEnd:data.dates[t],selected:false};
    }
    // Top warning can pair with one credit state. The pair competes at its higher
    // member priority; stress and above-MA are still alternatives, never a triple product.
    const top=active.find(r=>r.id==='ccc_top'),creditState=active.find(r=>r.id==='ccc_stress'||r.id==='ccc_above');
    const creditStack=top?.stackWithCredit!==false&&top?.action==='scale'&&creditState?.action==='scale'?{topRule:top.id,creditRule:creditState.id,creditLabel:creditState.label,topMultiplier:top.value,creditMultiplier:creditState.value,combinedMultiplier:top.value*creditState.value,target:cfg.baseExposure*top.value*creditState.value,topSignalDate:data.dates[top.sourceIndex],days:top.days,priority:Math.max(top.priority,creditState.priority),selected:false}:null;
    const stackApplies=r=>creditStack&&(r===top||r===creditState);
    const stackLabel=creditStack?`${top.label} × ${creditState.label}`:null;
    function rawRuleExposure(rule){
      if(stackApplies(rule))return creditStack.target;
      if(!rule)return cfg.baseExposure;
      if(rule.action==='flat')return 0;
      if(rule.action==='long'||isBottomFishing(rule))return rule.value;
      if(rule.action==='short')return -rule.value;
      if(rule.action==='blue_ladder')return blueLadder.target;
      return cfg.baseExposure*rule.value;
    }
    const bearGate=cfg.bearGateEnabled?((cfg.bearGateMethod??'ma200')==='ensemble'?bearGateEnsemble(data,t):bearGate200(data,t)):null;
    if(bearGate&&usesRevisionZero(cfg)){
      if(!data.revisionZeroWindows)throw new Error('缺少盈利修正周度数据。');
      const release=data.revisionZeroWindows[t];
      if(release){
        bearGate.revZeroOff=true;
        bearGate.revZeroWasActive=bearGate.active;
        bearGate.revZeroRelease=release;
        bearGate.active=false;
      }
    }
    // The bear gate applies to ordinary long exposure. Bottom-fishing entries bypass it.
    const gateApplies=r=>bearGate?.active&&r?.id!=='yellow'&&r?.id!=='blue'&&!isBottomRule(r?.id)&&rawRuleExposure(r)>0;
    const beforeBrake=r=>gateApplies(r)?rawRuleExposure(r)*bearGate.multiplier:rawRuleExposure(r);
    const brakeApplies=r=>drawdownGate?.active&&r?.id!=='yellow'&&r?.id!=='blue'&&beforeBrake(r)>0;
    const ruleExposure=r=>brakeApplies(r)?Math.min(3,beforeBrake(r))*.5:beforeBrake(r);
    const comparisonExposure=r=>limitRuleExposure(r,ruleExposure(r));
    const baseline=active.find(r=>r.id!=='blue'),blue=active.find(r=>r.id==='blue'&&['blue_ladder','long','scale'].includes(r.action));
    if(bearGate){bearGate.baselineBefore=limitRuleExposure(baseline,rawRuleExposure(baseline));bearGate.baselineAfter=comparisonExposure(baseline);bearGate.baselineGated=!!gateApplies(baseline);}
    if(drawdownGate){drawdownGate.baselineBefore=limitRuleExposure(baseline,beforeBrake(baseline));drawdownGate.baselineAfter=comparisonExposure(baseline);}
    let blueComparison=null;
    if(blue){
      // The comparison takes both sides after the CCC stress cap / GFSI限高 (and its release), so blue does not step
      // aside for a GFSI 4x that is then capped below blue's own target. Registered versions without the key compare
      // before the caps, as they always did; without the stress cap there is nothing to apply.
      const cappedForBlue=(r,x)=>cfg.blueCappedCompareEnabled===true&&cfg.cccStressBlueLimitEnabled?stressBlueLimit(data,cfg,t,defaultAsset,x,cfg.gfsiAboveCapEnabled===true&&r?.id===GFSI.id&&!!(mask&ABOVE_MASK)&&!stressSinceGfsi(data,r,t)).exposure:x;
      const blueExposure=cappedForBlue(blue,comparisonExposure(blue)),baselineExposure=cappedForBlue(baseline,comparisonExposure(baseline));
      const eligible=blueExposure+1e-12*Math.max(1,Math.abs(blueExposure),Math.abs(baselineExposure))>=baselineExposure;
      blueComparison={enabled:blue.onlyIfNotLower!==false,blueExposure,baselineExposure,baselineState:bearGate?.baselineGated?'熊市闸门后的'+(stackApplies(baseline)?stackLabel:baseline?.label||'常态'):stackApplies(baseline)?stackLabel:baseline?.label||'常态',baselineRule:baseline?.id||null,eligible,selected:false};
    }
    const applicable=active.filter(r=>!(r===blue&&blueComparison?.enabled&&!blueComparison.eligible));
    const winner=applicable[0],bottomFishing=isBottomFishing(winner);
    if(bearGate)bearGate.applied=!!gateApplies(winner);
    if(drawdownGate)drawdownGate.applied=!!brakeApplies(winner);
    if(creditStack)creditStack.selected=!!stackApplies(winner);
    let state=bearGate?.applied&&bearGate.multiplier===0?'熊市闸门':creditStack?.selected?stackLabel:winner?.label||'常态';
    if(bottomFishing)state+=' · 抄底仓位';
    if(bearGate?.applied&&bearGate.multiplier>0)state+=' · 熊市闸门×'+Number(bearGate.multiplier.toFixed(2));
    if(drawdownGate?.applied)state+=' · 回撤闸';
    if(blueLadder){blueLadder.selected=winner===ladder;if(blueLadder.selected)selection=ladderAsset;}
    if(blueComparison)blueComparison.selected=winner===blue;
    desired=ruleExposure(winner);
    let requested=desired;
    const financeAllowed=canFinance(winner);
    desired=limitRuleExposure(winner,desired);
    // 财报季灯灭：其他规则、闸门都算完以后仍是空仓，才换成做空。
    const season=usesSeason(cfg)?data.season[t]:null,flat=desired===0,overheat=OVERHEAT_IDS.has(winner?.id);
    const seasonRule=[...(overheat?[]:[SEASON_HURT_INDEX]),SEASON_INDEX].map(i=>cfg.rules[i]).find(r=>r.action!=='ignore')??null;
    const seasonShort=season?.on===false&&flat&&seasonRule?.value>0;
    if(seasonShort){
      desired=requested=-seasonRule.value;
      state+=seasonRule.id===SEASON.id?' · 财报季灯做空':' · 受伤做空';
    }
    const candidates=data.symbols.map((s,i)=>({...s,index:i})).filter(s=>{
      if(!(data.tradable[t]&(1<<s.index))||s.symbol==='BIL'||(!cfg.allowSynthetic&&s.synthetic))return false;
      return desired<0?s.leverage<0:s.leverage>0&&s.underlying===selection;
    }).sort((a,b)=>Math.abs(b.leverage)-Math.abs(a.leverage)||Number(a.synthetic)-Number(b.synthetic)||a.index-b.index);
    const tool=desired===0?null:candidates[0];
    const weight=tool?(financeAllowed?Math.abs(desired)/Math.abs(tool.leverage):Math.min(1,Math.abs(desired)/Math.abs(tool.leverage))):0;
    const weights=data.symbols.map(()=>0),bil=data.symbols.findIndex(s=>s.symbol==='BIL');
    if(tool)weights[tool.index]=weight;weights[bil]=1-weight;
    const originalExposure=tool?weight*tool.leverage:0;
    const limited=Math.abs(originalExposure-requested)>1e-9*Math.max(1,Math.abs(requested));
    const gfsiAbove=cfg.gfsiAboveCapEnabled===true&&winner?.id===GFSI.id&&!!(mask&ABOVE_MASK)&&!stressSinceGfsi(data,winner,t);
    const cccStressBlueLimit=cfg.cccStressBlueLimitEnabled?stressBlueLimit(data,cfg,t,defaultAsset,originalExposure,gfsiAbove):null;
    const bb=usesBb(cfg)?{...data.bbReadings[t],creditAboveRaw:!!(data.signals[t]&ABOVE_MASK),creditAbove:!!(mask&ABOVE_MASK),
      aboveSkipped:cfg.rules[ABOVE_INDEX].action!=='ignore'&&!!((data.signals[t]^mask)&ABOVE_MASK),capReleased:cccStressBlueLimit?.released===true}:null;
    const exposure=cccStressBlueLimit?.exposure??originalExposure;
    const winnerExit=exit?.bottom[winner?.id];
    if(winnerExit&&(!bottomFishing||Math.abs(exposure-winner.value)<1e-9))winnerExit.held=true;
    if(cccStressBlueLimit?.applied){
      const ratio=exposure/originalExposure;
      for(let j=0;j<weights.length;j++)if(j!==bil)weights[j]*=ratio;
      weights[bil]=1-sum(weights.filter((_,j)=>j!==bil));
      state+=cccStressBlueLimit.gfsiAbove?' · GFSI限高':' · CCC压力位蓝点限制';
    }
    const action=bottomFishing
      ? `${winner.label}：抄底仓位，${selection} ${number(winner.value)} 倍底层敞口`
      : winner?`${winner.label}：${ACTIONS[winner.action]}${!['flat','ignore'].includes(winner.action)?' '+number(winner.value)+(winner.action==='scale'?'':'×'):''}`:`常态：${selection} ${number(cfg.baseExposure)}×`;
    const duration=winner?.id==='yellow'?'锁定至解锁条件满足，不按天数到期':winner?.id===REV_ACCEL.id?`${revisionAccelReading(data.revisionAccel[t])}，条件保持时生效`:winner?.state?'条件保持时生效':winner?.exitOnWarning&&(winner.id==='blue'||winnerExit?.held)?`信号日 ${data.dates[winner.sourceIndex]}，${WARNING_EXIT_LABEL}`:winner?`信号日 ${data.dates[winner.sourceIndex]}，有效 ${winner.days} 个交易日（含信号日）`:'';
    const reasons=[winner?`${action}。${duration}；优先级 ${winner.priority}。`:`当前无已启用的预警规则生效，按常态 ${selection} ${number(cfg.baseExposure)} 倍配置。`];
    if(bearGate?.method==='ensemble'){
      const b=bearGate,f=b.families;
      const votes=`200日线且均线下行 ${f.trend.bullish}/${f.trend.total}、收盘高于均线 ${f.ma.bullish}/${f.ma.total}、月线 ${f.monthly.bullish}/${f.monthly.total}、动量 ${f.momentum.bullish}/${f.momentum.total} 看多`;
      reasons.unshift(`熊市闸门（四类投票）：${votes}${b.monthEnd?`（月线与动量按 ${b.monthEnd} 月末收盘判断）`:''}；乘数 = 四类看多比例的平均 = ${number(b.multiplier)}。${b.active?`常态多头 × ${number(b.multiplier)}；比较基准 ${number(b.baselineBefore)}× → ${number(b.baselineAfter)}×。${b.applied?'本次常态多头按乘数缩减，余款持有BIL。':'本次采用独立配置或原目标已非多头。'}`:b.revZeroOff?'处于零点释放窗口，不限制。':'全部看多，不限制。'}${b.ready?'':' 部分子信号历史不足，暂按看多计。'} 黄点锁仓与空头配置保留；蓝点抄底仍按敞口比较及自定义优先级执行。次一交易日收盘成交；看多比例回升即按比例恢复。`);
    }else if(bearGate){
      const b=bearGate;
      const status=!b.ready?`可用 ${b.count} 个复权收盘数据，须完整221个交易日以比较当前200日均线与21个交易日前均线；当前不触发。`:`QQQ收盘 / 200日均线 = ${number(b.priceToMA*100)}%；当前均线 / 21个交易日前均线 = ${number(b.maToPastMA*100)}%。${b.active||b.revZeroWasActive?'两项均低于100%，闸门条件命中。':'未同时低于100%，闸门未触发。'}`;
      reasons.unshift(`熊市闸门（同拟合·进取）：${status}${b.active?` 常态多头乘数为0；比较基准 ${number(b.baselineBefore)}× → ${number(b.baselineAfter)}×。${b.applied?'本次常态多头归零，余款持有BIL。':'本次采用独立配置或原目标已非多头。'}`:''} 黄点锁仓配置与空头配置保留；蓝点抄底仍按敞口比较及自定义优先级执行。次一交易日收盘成交；任一熊市条件不再满足即解除，其他规则状态继续更新。`);
    }
    if(bearGate?.revZeroOff)reasons.push(revisionZeroReason(bearGate.revZeroRelease));
    if(bottomFishing)reasons.push('抄底仓位首次生效时，次一交易日收盘一次性调整至目标。熊市闸门跳过该仓位。');
    if(winner?.id===REV_ACCEL.id)reasons.push('加速灯亮灯和熄灯后，次一交易日收盘都一次性调整至目标，不看再平衡带。');
    if(season)reasons.push(`${seasonReading(season)}。${seasonShort?`${seasonRule.id===SEASON.id?'当天按其他规则空仓':`当天按其他规则空仓，而且不是红点清的（市场受伤）`}，改为做空纳指 ${number(seasonRule.value)}×。`:season.on?'空仓时不做空。':!flat?'当天有仓位，不改动。':seasonRule?'做空倍数为 0，维持空仓。':`当天的空仓是红点清出来的（高位过热，市场没有受伤），不做空。`}`);
    if(creditStack){
      const c=creditStack;
      const explanation=`CCC见顶累乘${c.selected?'生效':'候选（本次未采用）'}：常态敞口 ${number(cfg.baseExposure)} × 见顶乘数 ${number(c.topMultiplier)} × ${c.creditLabel}乘数 ${number(c.creditMultiplier)} = ${number(c.target)}× 底层敞口。见顶信号日 ${c.topSignalDate}，有效 ${c.days} 个交易日（含信号日）；信用状态按当日条件。信用压力与高于200日线同时生效时只选优先级最高的一条，同级按表格顺序；组合以两条规则中较高的优先级 ${c.priority} 与其他规则比较。`;
      if(c.selected)reasons[bearGate?1:0]=explanation;else reasons.push(explanation);
    }
    if(drawdownGate){const g=drawdownGate;reasons.push(`回撤闸（同拟合·进取）：目标权重参考净值 ${number(g.referenceNAV)}，历史峰值 ${number(g.peak)}，回撤 ${number(g.drawdown*100)}%；${g.active?'已触发，常态多头目标乘0.5':'未触发或已解除'}。20%回撤触发，修复至10%以内解除；本次常态比较目标 ${number(g.baselineBefore)}× → ${number(g.baselineAfter)}×。${g.applied?'本次减半生效。':'本次采用蓝点、黄点专用配置、空头、空仓或其他限制，未额外压低目标。'} 参考净值自 ${g.referenceStartDate} 起连续累计，使用前一信号日最终目标ETF权重及本日复权收益，包含蓝点、空头和CCC封顶后的目标反馈；不计BIL收益、成本、融资利息及再平衡漂移，与图中实际净值口径不同。次一交易日收盘执行，蓝点仍按敞口比较和优先级覆盖，CCC压力限制继续最后封顶。`);}
    if(momentum)reasons.push(momentum.reason);
    if(blueComparison){
      const c=blueComparison;
      reasons.push(c.enabled?`蓝点敞口比较${c.eligible?'通过':'未通过'}：抄底目标 ${number(c.blueExposure)}× ${c.eligible?'≥':'<'} 当日${c.baselineState}目标 ${number(c.baselineExposure)}×（排除蓝点后按其他有效规则计算）。${!c.eligible?'不采用抄底配置，沿用当日配置。':c.selected?'本次按抄底配置执行。':'满足抄底门槛，但另有更高优先级规则生效。'}比较使用带方向的目标底层敞口，空头为负；不是ETF资金权重或漂移后的实际持仓。`:'蓝点敞口比较已关闭，按有效规则优先级决定是否采用抄底配置。');
    }
    if(yellowRule.action!=='ignore'&&yellowLock.triggerDate){
      if(yellowLock.locked){
        const checks=[];
        if(unlock.tdcEnabled)checks.push(`TDC ${finite(tdc)?number(tdc):'数据缺失'}（须 < ${number(unlock.tdcThreshold)}）`);
        if(unlock.priceEnabled)checks.push(`QQQ距52周高点 ${finite(dd52)?number(dd52*100)+'%':'数据缺失'}（须 ≥ -${number(unlock.repairPct)}%）`);
        if(unlock.blueEnabled)checks.push('等待新的实心蓝点永久解锁（空心蓝点不计）');
        reasons.push(`黄点锁定中，自 ${yellowLock.triggerDate} 触发；${checks.join('；')}。任一已启用条件满足即解除，缺失值不视为达标；黄点当日优先触发，下一信号日起检查解除。实心蓝点解锁与蓝点是否实际成交分开判断。`);
      }else reasons.push(`黄点已于 ${yellowLock.releaseDate} 信号日解除：${yellowLock.releaseReason}。解除后执行其他有效规则或常态；未出现新黄点前不重新锁定。`);
    }
    if(blueLadder)reasons.push(`${blueLadder.asset} 蓝点分批${blueLadder.selected?'生效':'候选'}：${blueExit?'自上次预警后':'最近40个交易日'}（${blueLadder.windowStart} 至 ${blueLadder.windowEnd}，含当日）有 ${blueLadder.count} 个实心蓝点日；上限 x=${number(blueLadder.cap)} 倍，分 n=${blueLadder.steps} 次加满，目标 ${number(blueLadder.cap)} × min(1, ${blueLadder.count}/${blueLadder.steps}) = ${number(blueLadder.target)} 倍。${blueExit?'新预警清空累计次数。':'旧蓝点移出窗口后不再计数，空心蓝点不计入。'}`);
    if(warningExit)reasons.push(warningExit.reason);
    if(applicable.length>1)reasons.push(`同时生效：${applicable.map(r=>r.label+'（'+r.priority+'）').join('、')}；${creditStack?.selected?'本次采用CCC见顶与所选信用状态的累乘组合，其余规则不累乘':'采用优先级最高者，同级按设置表顺序'}。`);
    if(limited)reasons.push(`期望 ${number(requested)}×；按当时可交易工具与资金权重不超过100%的限制，限仓前可实现目标 ${number(originalExposure)}×，余款持BIL。`);
    if(cccStressBlueLimit){
      const c=cccStressBlueLimit,vol=c.ready?`${number(c.volatility*100)}%`:'不足10个有效日收益';
      reasons.push(`CCC压力位蓝点限制：${c.active?'CCC极端压力（252日分位≥95）成立':'CCC极端压力未成立，本层不限制'}；监测当日默认标的（常态底层）${c.monitorAsset} 的10日年化实现波动率 ${vol}（复权日收益样本标准差 × √252，含信号日）。${c.active&&c.ready?`多头上限 min(3, 50% / ${vol}) = ${number(c.cap)}×；本层前目标 ${number(c.originalExposure)}× → 最终目标 ${number(c.exposure)}×。${c.applied?'已限制最终多头，蓝点优先级也不能越过此上限。':c.released?'BB回落且纳指（QQQ）收盘高于10日均线，保留本层前目标。':'原目标无需降低。'}${c.qqqAboveMa10!==undefined&&c.active&&c.ready&&c.cap<c.originalExposure?` 解除封顶另需纳指（QQQ）收盘高于10日均线：${c.qqqAboveMa10===null?'数据不足，按不满足':c.qqqAboveMa10?'满足':'不满足'}。`:''}`:''} 压力解除即撤除此上限，目标回到其他规则结果，不等待账户净值修复；实际成交仍按次一交易日收盘及再平衡带执行。`);
    }
    if(bb)reasons.push(bbReason(bb));
    const finalWeight=tool?weights[tool.index]:0;
    if(finalWeight>1)reasons.push(`${bottomFishing||isAttack(winner)?winner.label:'蓝点'}融资持有：${tool.symbol}目标资金权重 ${number(finalWeight*100)}%，超出自有资金的 ${number((finalWeight-1)*100)}% 记为融资负债；年利率固定5%，按实际日历天数/365计息，利息计入负债。`);
    if(tool?.synthetic)reasons.push(`${tool.symbol} 为研究合成序列，不是当时已上市ETF。`);
    if(drawdownGate)last.drawdownGate.prevWeights=weights.map((w,j)=>j===bil?0:w);
    const bottomSignalDate=bottomFishing&&exposure>0?data.dates[winner.sourceIndex]:null;
    const vixReversalSignalDate=winner?.id===TRIANGLE.id?bottomSignalDate:null;
    const gfsiSignalDate=winner?.id===GFSI.id?bottomSignalDate:null;
    const revAccelSignalDate=winner?.id===REV_ACCEL.id&&exposure>0?data.dates[winner.sourceIndex]:null;
    let allocationBreakdown;
    if(explain){
      const steps=[];
      let before=cfg.baseExposure;
      function addStep(label,operation,after){
        steps.push({label,...operation,before,after});
        before=after;
      }
      function operationFor(rule){
        if(rule.action==='flat')return {kind:'multiply',value:0};
        if(isBottomFishing(rule)||rule.action==='long'||rule.action==='short'){
          return {kind:'target',value:rule.action==='short'?-rule.value:rule.value};
        }
        if(rule.action==='blue_ladder'){
          const {cap,count,steps}=blueLadder;
          return {kind:'ladder',cap,count,steps,value:Math.min(1,count/steps)};
        }
        return {kind:'multiply',value:rule.value};
      }
      const selectedRules=creditStack?.selected?[top,creditState]:winner?[winner]:[];
      for(const rule of selectedRules){
        const operation=operationFor(rule);
        const after=operation.kind==='multiply'?before*operation.value:rawRuleExposure(rule);
        addStep(rule.label,operation,after);
      }
      if(bearGate?.applied)addStep('熊市闸门',{kind:'multiply',value:bearGate.multiplier},beforeBrake(winner));
      if(drawdownGate?.applied){
        if(before>3)addStep('回撤闸前的敞口上限',{kind:'cap',value:3},3);
        addStep('回撤闸',{kind:'multiply',value:drawdownGate.multiplier},requested);
      }
      if(seasonShort)addStep(RULES.find(r=>r.id===seasonRule.id).label,{kind:'target',value:desired},desired);
      if(requested!==desired)addStep('策略敞口限制',{kind:'target',value:desired},desired);
      if(Math.abs(desired-originalExposure)>1e-9)addStep('可交易工具限制',{kind:'target',value:originalExposure},originalExposure);
      if(cccStressBlueLimit?.applied){
        const {cap,monitorAsset,volatility,riskBudget,maxExposure}=cccStressBlueLimit;
        addStep('CCC压力位蓝点限制',{
          kind:'volatilityCap',value:cap,monitorAsset,volatility,riskBudget,maxExposure,
          factor:exposure/originalExposure
        },exposure);
      }
      const skipped=active.filter(rule=>!selectedRules.includes(rule)).map(rule=>({
        label:rule.label,priority:rule.priority,...operationFor(rule),
        reason:applicable.includes(rule)?'优先级未选中':'蓝点敞口比较未通过'
      }));
      allocationBreakdown={baseExposure:cfg.baseExposure,steps,skipped};
    }
    return{weights,exposure,...(bb?{bb}:{}),vixReversalSignalDate,gfsiSignalDate,...(revAccelSignalDate?{revAccelSignalDate}:{}),drawdownGate,desired:requested,selection,momentum,blueLadder,blueComparison,creditStack,bearGate,cccStressBlueLimit,yellowLock,...(season?{season}:{}),winner:seasonShort?seasonRule.id:winner?.id||null,...(seasonShort?{flatRule:winner?.id??null}:{}),winnerDate:winner&&!winner.state&&winner.id!=='yellow'?data.dates[winner.sourceIndex]:winner?.id==='yellow'?yellowLock.triggerDate:null,activeRules:[...active.map(rule=>rule.id),...(seasonShort?[seasonRule.id]:[])],state,reasons,limited,synthetic:!!tool?.synthetic,...(warningExit?{warningExit}:{}),...(allocationBreakdown?{allocationBreakdown}:{})};
  }
  function publishedTarget(data,t,target,configVersion){
    const {selection,state,reasons,allocationBreakdown,vixReversalSignalDate,gfsiSignalDate,revAccelSignalDate,ensemble,bottomEntries}=target;
    return {configVersion,signalDate:data.dates[t],
      weights:Object.fromEntries(data.symbols.flatMap((s,i)=>target.weights[i]===0?[]:[[s.symbol,target.weights[i]]])),
      selection,state,reasons,allocationBreakdown,...(vixReversalSignalDate?{vixReversalSignalDate}:{}),...(gfsiSignalDate?{gfsiSignalDate}:{}),...(revAccelSignalDate?{revAccelSignalDate}:{}),...(ensemble?{ensemble,bottomEntries}:{})};
  }
  function advanceDrawdownGate(data,t,last){
    const m=last.drawdownGate||(last.drawdownGate={nav:1,peak:1,active:false,prevWeights:null,triggerDate:null,releaseDate:null});
    let ret=0;
    if(m.prevWeights)for(let j=0;j<m.prevWeights.length;j++){
      if(!m.prevWeights[j])continue;
      const r=data.returns[t]?.[j];
      if(typeof r!=='number'||!Number.isFinite(r))throw new Error(`${data.dates[t]} 回撤闸缺少 ${data.symbols[j].symbol} 有效复权收益。`);
      ret+=m.prevWeights[j]*r;
    }
    m.nav*=1+ret;
    if(!(m.nav>0)||!Number.isFinite(m.nav))throw new Error(`${data.dates[t]} 回撤闸参考净值耗尽或无效，回测终止。`);
    m.peak=Math.max(m.peak,m.nav);const dd=m.nav/m.peak-1;
    if(dd<=-.2+1e-12){if(!m.active)m.triggerDate=data.dates[t];m.active=true;}
    else if(dd>=-.1-1e-12){if(m.active)m.releaseDate=data.dates[t];m.active=false;}
    return{enabled:true,active:m.active,referenceNAV:m.nav,peak:m.peak,drawdown:dd,trigger:.2,recovery:.1,multiplier:m.active?.5:1,triggerDate:m.triggerDate,releaseDate:m.releaseDate,referenceStartDate:data.dates[0],basis:'target_weight_etf_return',applied:false};
  }
  // CCC extreme stress (bit 7) on any row from the GFSI signal day through t.
  function stressSinceGfsi(data,r,t){for(let k=r.sourceIndex;k<=t;k++)if(data.signals[k]&(1<<7))return true;return false;}
  function stressBlueLimit(data,cfg,t,monitorAsset,originalExposure,gfsiAbove=false){
    const index=data.symbols.findIndex(s=>s.symbol===monitorAsset&&s.leverage===1);
    const sample=index<0?[]:data.returns.slice(Math.max(0,t-9),t+1).map(row=>row[index]);
    const ready=sample.length===10&&sample.every(v=>typeof v==='number'&&Number.isFinite(v));
    const mean=ready?sum(sample)/10:0;
    const volatility=ready?Math.sqrt(sum(sample.map(v=>(v-mean)**2))/9)*Math.sqrt(252):null;
    const cap=ready?Math.min(3,volatility===0?Infinity:.5/volatility):null;
    // GFSI限高: a GFSI 4x entry while credit is already above its 200-day line, before the CCC stress percentile
    // switches the cap on (2011-08), takes the same cap and release. Once stress has occurred since the GFSI
    // signal day, GFSI限高 no longer applies (stressSinceGfsi; 2026-12-20).
    const stress=!!(data.signals[t]&(1<<7)),active=stress||gfsiAbove;
    const capped=active&&ready&&originalExposure>0?Math.min(originalExposure,cap):originalExposure;
    // Credit healing alone is not enough: a BB rollover while the Nasdaq-100 is still falling (2008-11)
    // released 4x into a whipsaw. The release also needs the QQQ close above its 10-day average.
    const qqqAboveMa10=cfg.cccStressBbReleaseEnabled?closeAboveMa10(data,t,'QQQ'):null;
    const released=cfg.cccStressBbReleaseEnabled&&data.bbReadings[t].falling&&qqqAboveMa10===true&&capped<originalExposure;
    const exposure=released?originalExposure:capped;
    return{enabled:true,active,ready,monitorAsset,monitorBasis:'default',window:10,riskBudget:.5,maxExposure:3,volatility,cap,originalExposure,exposure,applied:exposure<originalExposure-1e-12,creditSourceDate:data.readings?.[t]?.[5]??null,...(cfg.cccStressBbReleaseEnabled?{released,qqqAboveMa10}:{}),...(gfsiAbove&&!stress?{gfsiAbove:true}:{})};
  }
  // Close of row t against the simple average of the last 10 closes, rebuilt from adjusted daily returns.
  // Null when the asset or any of the nine returns is missing.
  function closeAboveMa10(data,t,symbol){
    const index=data.symbols.findIndex(s=>s.symbol===symbol&&s.leverage===1);
    if(index<0||t<9)return null;
    let level=1,total=1;
    for(let i=t-8;i<=t;i++){
      const r=data.returns[i]?.[index];
      if(typeof r!=='number'||!Number.isFinite(r))return null;
      level*=1+r;total+=level;
    }
    return level>total/10;
  }
  // Match QQQ < MA200 && MA200 < MA200.shift(21). A common price
  // scale cancels in both comparisons; the two 200-close windows need 221 closes.
  // E2 ensemble: four trend families on QQQ adjusted closes, each averaged over a fixed
  // neighbourhood of parameters, then averaged equally. 1 = all bullish, 0 = all bearish.
  // Daily families use closes through t. Monthly families use the latest month-end close
  // strictly before t, so they change on the first session of a month and stay causal live.
  const ensembleCache=new WeakMap();
  function ensembleSeries(data){
    const n=data.dates.length,hit=ensembleCache.get(data);
    if(hit&&hit.n===n&&hit.returns===data.returns)return hit;
    const qi=data.symbols.findIndex(s=>s.symbol==='QQQ'),bi=data.symbols.findIndex(s=>s.symbol==='BIL');
    if(qi<0)throw new Error('熊市闸门缺少QQQ复权行情。');
    if(bi<0)throw new Error('熊市闸门缺少BIL收益。');
    const P=new Float64Array(n),CR=new Float64Array(n),S=new Float64Array(n+1);let bad=n;
    P[0]=1;CR[0]=1;S[1]=1;
    for(let t=1;t<n;t++){
      const r=data.returns[t]?.[qi],b=data.returns[t]?.[bi];
      if(typeof r!=='number'||!Number.isFinite(r)||r<=-1||typeof b!=='number'||!Number.isFinite(b)||b<=-1){bad=t;break;}
      P[t]=P[t-1]*(1+r);CR[t]=CR[t-1]*(1+b);S[t+1]=S[t]+P[t];
    }
    const monthEnds=[];for(let i=0;i+1<n;i++)if(data.dates[i].slice(0,7)!==data.dates[i+1].slice(0,7))monthEnds.push(i);
    const out={n,returns:data.returns,P,CR,S,bad,monthEnds};ensembleCache.set(data,out);return out;
  }
  function bearGateEnsemble(data,t){
    const s=ensembleSeries(data);
    if(t>=s.bad)throw new Error('熊市闸门缺少有效QQQ或BIL复权收益 '+data.dates[s.bad]);
    const {P,CR,S,monthEnds}=s,below=(a,b)=>a/b<1-1e-12;
    const ma=(k,i)=>i>=k-1?(S[i+1]-S[i+1-k])/k:NaN;
    const fam=()=>({bullish:0,total:0,ready:0});
    const f={trend:fam(),ma:fam(),monthly:fam(),momentum:fam()};
    const vote=(g,ready,bear)=>{g.total++;if(ready)g.ready++;if(!(ready&&bear))g.bullish++;};
    for(const k of ENSEMBLE.trend)for(const l of ENSEMBLE.slope){const m=ma(k,t),q=t-l>=0?ma(k,t-l):NaN;vote(f.trend,Number.isFinite(m)&&Number.isFinite(q),below(P[t],m)&&below(m,q));}
    for(const k of ENSEMBLE.ma){const m=ma(k,t);vote(f.ma,Number.isFinite(m),below(P[t],m));}
    let lo=0,hi=monthEnds.length;while(lo<hi){const mid=(lo+hi)>>1;if(monthEnds[mid]<=t-1)lo=mid+1;else hi=mid;}
    const j=lo-1,e=j>=0?monthEnds[j]:null;
    for(const m of ENSEMBLE.months){const ready=j>=m-1;let avg=NaN;if(ready){avg=0;for(let i=j-m+1;i<=j;i++)avg+=P[monthEnds[i]];avg/=m;}vote(f.monthly,ready,ready&&below(P[e],avg));}
    for(const L of ENSEMBLE.momentum){const ready=j>=L,a=ready?monthEnds[j-L]:null;vote(f.momentum,ready,ready&&below(P[e]/P[a],CR[e]/CR[a]));}
    const share=g=>g.bullish/g.total,multiplier=(share(f.trend)+share(f.ma)+share(f.monthly)+share(f.momentum))/4;
    const ready=Object.values(f).every(g=>g.ready===g.total);
    return{method:'ensemble',asset:'QQQ',date:data.dates[t],monthEnd:e===null?null:data.dates[e],ready,families:f,multiplier,active:multiplier<1-1e-12};
  }
  function bearGate200(data,t){
    const period=200,slopeLookback=21,required=period+slopeLookback,j=data.symbols.findIndex(s=>s.symbol==='QQQ');
    if(j<0)throw new Error('熊市闸门缺少QQQ复权行情。');
    if(t<required-1)return{asset:'QQQ',period,slopeLookback,date:data.dates[t],ready:false,count:t+1,priceToMA:null,maToPastMA:null,below:false,maFalling:false,active:false,multiplier:0};
    const closes=[1];let price=1;
    for(let i=t-required+2;i<=t;i++){
      const r=data.returns[i]?.[j];
      if(typeof r!=='number'||!Number.isFinite(r)||r<=-1)throw new Error('熊市闸门缺少有效QQQ复权收益 '+data.dates[i]);
      price*=1+r;closes.push(price);
    }
    const ma=sum(closes.slice(slopeLookback))/period,pastMA=sum(closes.slice(0,period))/period;
    const priceToMA=price/ma,maToPastMA=ma/pastMA;
    if(!Number.isFinite(priceToMA)||priceToMA<=0||!Number.isFinite(maToPastMA)||maToPastMA<=0)throw new Error('熊市闸门计算失败 '+data.dates[t]);
    const below=priceToMA<1-1e-12,maFalling=maToPastMA<1-1e-12;
    return{asset:'QQQ',period,slopeLookback,date:data.dates[t],ready:true,count:required,priceToMA,maToPastMA,below,maFalling,active:below&&maFalling,multiplier:0};
  }
  function grossReturn(data,symbol,start,end){
    const j=data.symbols.findIndex(s=>s.symbol===symbol);
    if(j<0)throw new Error('动量选品缺少 '+symbol);
    let growth=1;
    for(let i=start+1;i<=end;i++){
      const r=data.returns[i]?.[j];
      if(!Number.isFinite(r)||r<=-1)throw new Error('动量选品收益缺失 '+data.dates[i]);
      growth*=1+r;
    }
    return growth;
  }
  function weekStart(date){
    const day=new Date(date+'T00:00:00Z');
    return +day-((day.getUTCDay()+6)%7)*86400000;
  }
  function advanceLongBond(data,t,wasActive){
    const {lag,lookback,onBp,offBelowBp}=MOMENTUM.longBond;
    if(!data.dgs30||typeof data.dgs30!=='object')throw new Error('动量选品缺少 FRED DGS30 收益率数据，不能静默关闭长债过滤。');
    const observationDate=data.dates[t-lag]??null;
    const baselineDate=data.dates[t-lag-lookback]??null;
    // An explicit null carries the state forward. An absent key is a missing input.
    for(const d of [observationDate,baselineDate])if(d!==null&&!Object.hasOwn(data.dgs30,d))throw new Error(`动量选品缺少 ${d} 的 DGS30 收益率输入。`);
    const observed=observationDate===null?null:data.dgs30[observationDate],baseline=baselineDate===null?null:data.dgs30[baselineDate];
    const deltaBp=Number.isInteger(observed)&&Number.isInteger(baseline)?observed-baseline:null;
    const active=deltaBp===null?wasActive:deltaBp>=(wasActive?offBelowBp:onBp);
    return{active,deltaBp,observationDate,baselineDate};
  }
  function momentumChoice(data,t,memory,method=DEFAULT_MOMENTUM_METHOD,vote=false){
    const {lookback,skip,weakness}=MOMENTUM,options=MOMENTUM_METHODS[method];
    const date=data.dates[t],previous=data.dates[t-1];
    const monthStart=!previous||date.slice(0,7)!==previous.slice(0,7);
    const m=memory.momentum??={monthlySelection:'QQQ',selection:'QQQ',decisionDate:null,scores:null,weakness:null,bond:null};
    if(monthStart){
      m.weakness=null;
      if(t>=lookback){
        const start=t-lookback,end=t-skip;
        const qqq=grossReturn(data,'QQQ',start,end),soxx=grossReturn(data,'SOXX',start,end);
        if(vote){
          let soxxVotes=0,counted=0;
          for(const lb of MOMENTUM_VOTE_LOOKBACKS){
            if(t<lb)continue;
            counted++;
            if(grossReturn(data,'SOXX',t-lb,end)>grossReturn(data,'QQQ',t-lb,end))soxxVotes++;
          }
          if(soxxVotes*2>counted)m.monthlySelection='SOXX';
          if(soxxVotes*2<counted)m.monthlySelection='QQQ';
          m.votes={SOXX:soxxVotes,of:counted};
        }else{
          if(soxx>qqq)m.monthlySelection='SOXX';
          if(qqq>soxx)m.monthlySelection='QQQ';
          delete m.votes;
        }
        m.scores={QQQ:qqq-1,SOXX:soxx-1};
        m.decisionDate=date;
        m.from=data.dates[start];
        m.through=data.dates[end];
      }
    }
    // Resolve the lagged bond layer before checking for a same-day release.
    const wasActive=m.bond?.active??false;
    m.bond=options.longBond?advanceLongBond(data,t,wasActive):null;
    const active=m.bond?.active??false;
    if(options.weakness&&m.monthlySelection==='SOXX'){
      const weekCheck=!monthStart&&m.selection==='SOXX'&&weekStart(date)!==weekStart(previous);
      const released=!monthStart&&wasActive&&!active&&!m.weakness?.locked;
      if(monthStart||weekCheck||released){
        const change=days=>grossReturn(data,'SOXX',t-days,t)/grossReturn(data,'QQQ',t-days,t)-1;
        const shortChange=change(weakness.short),longChange=change(weakness.long);
        m.weakness={date,check:monthStart?'month':released?'bond_release':'week',shortChange,longChange,locked:shortChange<0&&longChange<0};
      }
    }
    m.selection=m.monthlySelection==='SOXX'&&!m.weakness?.locked&&!active?'SOXX':'QQQ';
    const monthly=m.scores?`月度动量（${m.decisionDate}）选 ${m.monthlySelection}，QQQ ${number(m.scores.QQQ*100)}%，SOXX ${number(m.scores.SOXX*100)}%${m.votes?`，回看投票 SOXX ${m.votes.SOXX}/${m.votes.of}`:''}`:'月度动量等待完整观察期';
    const reasons=[`选品方法 ${options.label}`,monthly];
    if(options.weakness)reasons.push(m.weakness?`相对走弱（${m.weakness.date}）21日 ${number(m.weakness.shortChange*100)}%，63日 ${number(m.weakness.longChange*100)}%，${m.weakness.locked?'本月锁定 QQQ':'未触发'}`:'相对走弱未触发');
    if(m.bond){
      const {deltaBp,observationDate,baselineDate}=m.bond;
      reasons.push(`DGS30 过滤${active?'开启':'关闭'}，${deltaBp===null?'缺少所需观测值，沿用状态':`${observationDate} 较 ${baselineDate} 变动 ${deltaBp} bp`}`);
    }
    reasons.push(`动量选品结果 ${m.selection}`);
    return{...m,method,reason:reasons.join('。 ')+'。'};
  }
  function stats(history,turnover){
    const years=(Date.parse(history.at(-1).date)-Date.parse(history[0].date))/86400000/365.25;
    const returns=history.slice(1).map((p,i)=>p.nav/history[i].nav-1),mean=sum(returns)/returns.length;
    const vol=returns.length>1?Math.sqrt(sum(returns.map(r=>(r-mean)**2))/(returns.length-1))*Math.sqrt(252):0;
    let peak=history[0],max={value:0,peakDate:peak.date,troughDate:peak.date,peakNav:peak.nav,troughNav:peak.nav,recoveryDate:null};
    for(const p of history){if(p.nav>=peak.nav)peak=p;const dd=p.nav/peak.nav-1;if(dd<max.value)max={value:dd,peakDate:peak.date,troughDate:p.date,peakNav:peak.nav,troughNav:p.nav,recoveryDate:null};}
    if(max.value<0){const recovered=history.find(p=>p.date>=max.troughDate&&p.nav>=max.peakNav);max.recoveryDate=recovered?.date||null;}else max.recoveryDate=max.troughDate;
    return{cagr:(history.at(-1).nav/history[0].nav)**(1/years)-1,mdd:max.value,sharpe:vol>0?mean*252/vol:null,vol,mult:history.at(-1).nav/history[0].nav,turn_yr:sum(turnover.slice(1))/years,drawdown:max};
  }
  function extendInputs(panel,extension,rates,vixTermRelease,config,gfsiSignals=panel.gfsiSignals,bbOas,revisionZero,breadthSignals=panel.breadthSignals,ensembleSignals){
    const data=extendPanel(panel,extension,rates,vixTermRelease,config,gfsiSignals,breadthSignals,ensembleSignals);
    return withEnsembleInputs(withRevisionInputs(withBbInputs(data,config,bbOas),config,revisionZero),config,ensembleSignals);
  }
  function extendPanel(panel,extension,rates,vixTermRelease,config,gfsiSignals,breadthSignals,ensembleSignals){
    const source={...panel,vixTermRelease,gfsiSignals,...(breadthSignals?{breadthSignals}:{}),...(rates?{dgs30:{...rates.yieldsBp},meta:{...panel.meta,dgs30CSVHash:rates.csvSHA256}}:{})};
    if(!extension||extension.inputHash!==panel.meta.inputHash||extension.baseEnd!==panel.meta.end||!extension.rows?.length)return source;
    let signalThrough=extension.signalThrough;
    if(usesTriangle(config)&&!hasTriangleCoverage(vixTermRelease,signalThrough)){
      if(!hasTriangleCoverage(vixTermRelease,panel.meta.end))return source;
      signalThrough=vixTermRelease.through;
    }
    if(usesGfsi(config)&&!hasGfsiCoverage(gfsiSignals,signalThrough)){
      if(!hasGfsiCoverage(gfsiSignals,panel.meta.end))return source;
      signalThrough=gfsiSignals.through;
    }
    if(usesBreadth(config)&&!hasBreadthCoverage(breadthSignals,signalThrough)){
      if(!hasBreadthCoverage(breadthSignals,panel.meta.end))return source;
      signalThrough=breadthSignals.through;
    }
    if(usesEnsemble(config)&&!hasEnsembleCoverage(ensembleSignals,signalThrough)){
      if(!hasEnsembleCoverage(ensembleSignals,panel.meta.end))return source;
      signalThrough=ensembleSignals.through;
    }
    const rows=extension.rows;
    return {...source,signalThrough,
      meta:{...source.meta,end:rows.at(-1).date,signalThrough},
      dates:[...panel.dates,...rows.map(r=>r.date)],
      returns:[...panel.returns,...rows.map(r=>r.returns)],
      costs:[...panel.costs,...rows.map(r=>r.costs)],
      tradable:[...panel.tradable,...rows.map(r=>r.tradable)],
      signals:[...panel.signals,...rows.map(r=>r.signals??0)],
      readings:[...panel.readings,...rows.map(r=>r.readings??null)],
      yellowContext:{
        tdc:[...panel.yellowContext.tdc,...rows.map(r=>r.tdc??null)],
        qqqDrawdown52:[...panel.yellowContext.qqqDrawdown52,...rows.map(r=>r.dd52??null)]
      },
      ...(rates?{dgs30:{...source.dgs30,...Object.fromEntries(rows.map((r,i)=>[rows[i-1]?.date??panel.meta.end,r.dgs30LagBp??null]))}}:{})
    };
  }
  function run(data,input){
    if(data?.schemaVersion!==1||!Array.isArray(data.dates)||!data.symbols?.some(s=>s.symbol==='BIL')||RULES.some((r,i)=>!isEventRule(r.id)&&data.signalTypes?.[i]!==r.id))throw new Error('自定义回测数据不完整，请刷新重试。');
    const cfg=validate(input,data),start=data.dates.findIndex(d=>d>=cfg.start),end=data.dates.findLastIndex(d=>d<=cfg.end);
    if(start<1||end<=start)throw new Error('所选日期内至少需要两个交易日。');
    if(cfg.rules[4].action!=='ignore'&&(cfg.rules[4].unlock.tdcEnabled||cfg.rules[4].unlock.priceEnabled)&&(!data.yellowContext||data.yellowContext.tdc?.length!==data.dates.length||data.yellowContext.qqqDrawdown52?.length!==data.dates.length))throw new Error('缺少黄点条件解锁的TDC或QQQ修复历史，请刷新页面重试。');
    const signalEnd=data.signalThrough?data.dates.findLastIndex(d=>d<=data.signalThrough):end;
    const targets=targetSeries(data,cfg,Math.min(end,signalEnd));
    const targetIndex=t=>Math.min(t,signalEnd);
    for(let t=start-1;t<end;t++){const c=targets[targetIndex(t)].cccStressBlueLimit;if(c?.active&&c.originalExposure>0&&!c.ready)throw new Error(`${data.dates[targetIndex(t)]} CCC压力位蓝点限制缺少 ${c.monitorAsset} 完整10个有效日收益，请补全数据后重试。`);}
    const bil=data.symbols.findIndex(s=>s.symbol==='BIL'),qi=data.symbols.findIndex(s=>s.symbol==='QQQ'),turnover=[],history=[],benchmark=[],points={},trades=[];
    let h=targets[targetIndex(start-1)].weights.slice(),benchmarkNav=1,limitedDays=0,syntheticDays=0,costPaid=0,rebalanceDays=0,financingDays=0,financingInterestPaid=0,bearGateDays=0,bearGateAppliedDays=0,revZeroReleaseDays=0,revAccelDays=0,seasonShortDays=0,cccStressBlueLimitDays=0,drawdownGateDays=0,drawdownGateAppliedDays=0;
    for(let t=start;t<=end;t++){
      const target=targets[targetIndex(t-1)],date=data.dates[t];let rebalanced=false,turn=0,financingInterest=0;
      if(t>start){
        const days=(Date.parse(date)-Date.parse(data.dates[t-1]))/86400000;
        h=h.map((v,j)=>{if(j===bil&&v<0){const interest=-v*FINANCING_RATE*days/365;financingInterest=interest;return v-interest;}return v*(1+data.returns[t][j]);});
        financingInterestPaid+=financingInterest;benchmarkNav*=1+data.returns[t][qi];
      }
      let nav=sum(h);if(!(nav>0)||!Number.isFinite(nav))throw new Error(`${date} 净值已耗尽、为非正数或发生数值溢出，回测终止；不会将结果截为正净值。`);
      const before=h.map(v=>v/nav),delta=target.weights.map((v,j)=>Math.abs(v-before[j]));
      const reasons=target.reasons.slice();
      const previousTarget=targets[targetIndex(Math.max(0,t-2))];
      const enterBottomPosition=(entersBottom(target,previousTarget)||leavesAttack(target,previousTarget))&&delta.some(d=>d>1e-9);
      if(t>start&&(enterBottomPosition||Math.max(...delta)>cfg.band+1e-12||target.weights.some((v,j)=>(v>1e-9)!==(before[j]>1e-9)))){
        const cost=sum(delta.map((d,j)=>d*(j===bil&&(before[bil]<0||target.weights[bil]<0)?0:data.costs[t][j])*cfg.costMultiplier));
        if(!Number.isFinite(cost)||cost>=1)throw new Error(`${date} 交易成本导致资产耗尽或数值溢出，回测终止。`);
        costPaid+=nav*cost;nav*=1-cost;h=target.weights.map(v=>v*nav);rebalanced=true;turn=sum(delta)/2;rebalanceDays++;
      }
      const weights=h.map(v=>v/nav),exposure=sum(weights.map((w,j)=>w*data.symbols[j].leverage));
      const rebalanceOnly=!enterBottomPosition&&target.weights.every((w,j)=>Math.abs(w-previousTarget.weights[j])<=1e-9);
      if(rebalanced){
        const beforeExposure=sum(before.map((w,j)=>w*data.symbols[j].leverage));
        data.symbols.forEach((s,j)=>{
          if(j===bil||Math.abs(weights[j]-before[j])<=1e-9)return;
          const kind=before[j]<=1e-9?'buy':weights[j]<=1e-9?'sell':weights[j]>before[j]?'add':'reduce';
          trades.push({date,signalDate:data.dates[targetIndex(t-1)],type:kind,symbol:s.symbol,weightBefore:before[j],weightAfter:weights[j],weightChange:weights[j]-before[j],exposureBefore:beforeExposure,exposureAfter:exposure,cashBefore:before[bil],cashAfter:weights[bil],state:target.state,inverse:s.leverage<0,leverage:s.leverage,rebalanceOnly,reason:rebalanceOnly?'rebalancing_band':'target_update',reasonDate:date,band:cfg.band});
        });
      }
      if(weights[bil]<-1e-9)financingDays++;
      if(financingInterest>0||weights[bil]<-1e-9)reasons.push(`本期融资利息 ${number(financingInterest)}（初始资金=1），期末融资负债占净资产 ${number(Math.max(0,-weights[bil])*100)}%；融资年利率固定5%。负现金代表借款，不是负BIL持仓。`);
      if(target.drawdownGate?.active)drawdownGateDays++;
      if(target.drawdownGate?.applied)drawdownGateAppliedDays++;
      if(target.bearGate?.active)bearGateDays++;
      if(target.bearGate?.applied)bearGateAppliedDays++;
      if(t-1<=signalEnd&&target.bearGate?.revZeroWasActive)revZeroReleaseDays++;
      if(target.revAccelSignalDate||target.bottomEntries?.some(entry=>entry?.startsWith('rev ')))revAccelDays++;
      if(isFlatOnly(target.winner)||target.ensemble?.members.some(m=>isFlatOnly(m.rule)))seasonShortDays++;
      if(target.cccStressBlueLimit?.applied)cccStressBlueLimitDays++;
      if(target.limited)limitedDays++;
      if(weights.some((w,j)=>w>1e-9&&data.symbols[j].synthetic))syntheticDays++;
      if(t===start)reasons.push('窗口首日收盘继承前一交易日目标，净值从1起算；首日不虚构成交，下一交易日起计收益和成本。');
      if(rebalanced&&rebalanceOnly)reasons.push(`目标不变，实际资金权重偏离超过 ${number(cfg.band*100)} 个百分点，按自定义再平衡带调仓。`);
      points[date]={signalDate:data.dates[targetIndex(t-1)],state:target.state,selection:target.selection,holdings:weights.flatMap((w,j)=>j!==bil&&w>1e-9?[[data.symbols[j].symbol,w]]:[]),cash:weights[bil],exposure,targetHoldings:target.weights.flatMap((w,j)=>j!==bil&&w>1e-9?[[data.symbols[j].symbol,w]]:[]),targetCash:target.weights[bil],targetExposure:target.exposure,rebalanced,reasons,nav,benchmarkNav,band:cfg.band,rebalanceOnly,momentum:target.momentum,blueLadder:target.blueLadder,blueComparison:target.blueComparison,creditStack:target.creditStack,bearGate:target.bearGate,drawdownGate:target.drawdownGate,cccStressBlueLimit:target.cccStressBlueLimit,yellowLock:target.yellowLock,financingInterest,financingAnnualRate:FINANCING_RATE,
        ...(target.ensemble?{ensemble:target.ensemble}:{}),...(target.bb?{bb:target.bb}:{}),winningRule:target.winner,...(target.flatRule!==undefined?{flatRule:target.flatRule}:{}),...(target.season?{season:target.season}:{}),activeRules:target.activeRules,vixReversalSignalDate:target.vixReversalSignalDate,...(target.gfsiSignalDate?{gfsiSignalDate:target.gfsiSignalDate}:{}),...(target.revAccelSignalDate?{revAccelSignalDate:target.revAccelSignalDate}:{}),...(target.warningExit?{warningExit:target.warningExit}:{})};
      history.push({date,nav});benchmark.push({date,nav:benchmarkNav});turnover.push(turn);
    }
    const metrics=stats(history,turnover),benchmarkMetrics=stats(benchmark,turnover.map(()=>0));
    const gfsiMarks=key=>hasGfsiCoverage(data.gfsiSignals,cfg.start)?data.dates.slice(start,end+1).filter(date=>Object.hasOwn(data.gfsiSignals[key]??{},date)):[];
    return{config:cfg,range:{start:data.dates[start],end:data.dates[end]},history,benchmark,metrics,benchmarkMetrics,gfsiDates:gfsiMarks('events'),gfsiRepeatDates:gfsiMarks('restarts'),gfsiTopDates:gfsiMarks('tops'),details:{points,trades},...(cfg.ensemble?{latestTarget:{signalDate:data.dates[targets.length-1],ensemble:targets.at(-1).ensemble}}:{}),audit:{inputHash:data.meta.inputHash,...(usesBb(cfg)?{bbCSVHash:data.bbCSVHash}:{}),...(usesGfsi(cfg)?{gfsiSignalDates:Object.keys(data.gfsiSignals.events).filter(date=>date<=cfg.end).sort(),...(usesGfsiTop(cfg)?{gfsiRepeatDates:Object.keys(data.gfsiSignals.restarts??{}).filter(date=>date<=cfg.end).sort(),gfsiTopDates:Object.keys(data.gfsiSignals.tops).filter(date=>date<=cfg.end).sort()}:{})}:{}),...(data.meta.dgs30CSVHash?{dgs30CSVHash:data.meta.dgs30CSVHash}:{}),...(usesRevisionZero(cfg)||usesRevisionAccel(cfg)||usesSeason(cfg)?{revisionZero:data.revisionZeroSource}:{}),...(usesRevisionAccel(cfg)?{revAccelDays}:{}),...(usesSeason(cfg)?{seasonShortDays}:{}),days:history.length,bearGateDays,bearGateAppliedDays,revZeroReleaseDays,drawdownGateDays,drawdownGateAppliedDays,cccStressBlueLimitDays,limitedDays,syntheticDays,rebalanceDays,costPaid,financingDays,financingInterestPaid,financingAnnualRate:FINANCING_RATE},sourceMeta:copy(data.meta)};
  }
  function readings(data,cfg={}){return Object.fromEntries(data.dates.flatMap((d,i)=>{const v=data.readings[i],mask=data.signals[i];return v?[[d,{temperature:v[0],tdc:v[1],creditSpread:v[2],creditMA200:v[3],creditPercentile:v[4],creditSourceDate:v[5],creditStress:!!(mask&(1<<7)),creditAbove:!!(effectiveMask(data,cfg,i)&ABOVE_MASK),...(usesBb(cfg)?{creditAboveRaw:!!(mask&ABOVE_MASK),bb:data.bbReadings[i]}:{})}]]:[];}));}
  root.CustomBacktest=Object.freeze({RULES,ACTIONS,WARNING_EXIT_LABEL,actionLabel,MOMENTUM_METHODS,DEFAULT_MOMENTUM_METHOD,MOMENTUM_VOTE_LOOKBACKS,BEAR_GATE_METHODS,DEFAULT_BEAR_GATE_METHOD,bearGateEnsemble,defaults,validate,ruleValueMax,usesMomentum,usesDgs30,usesTriangle,hasTriangleCoverage,usesGfsi,usesGfsiTop,hasGfsiCoverage,usesBreadth,hasBreadthCoverage,usesBb,withBbInputs,bbReason,usesRevisionZero,usesRevisionAccel,usesSeason,isFlatOnly,seasonRows,seasonReading,actionsFor,REVISION_ACCEL_CARRY,revisionZeroEvents,withRevisionInputs,revisionZeroReason,isBottomRule,usesEnsemble,hasEnsembleCoverage,withEnsembleInputs,entersBottom,resolveTarget,targetSeries,publishedTarget,bearGate200,momentumChoice,stats,extendInputs,run,readings});
})(typeof window!=='undefined'?window:globalThis);
