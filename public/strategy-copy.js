// 页面上随所选策略切换的文字。只看登记配置：带 ensemble 的是多套平均（Exeter-River），否则是单套（Exeter）。
(function(root){
  'use strict';
  const num=n=>String(Number(Number(n).toFixed(2)));
  const times=n=>`${n<-1e-9?'−':''}${num(Math.abs(n))}×`;   // 倍数，做空用负号
  const members=point=>point?.ensemble?.groups??[];
  function of(strategy){
    const c=strategy.configSnapshot,name=strategy.name,e=c.ensemble,band=num(c.band*100),uses=id=>c.rules.some(r=>r.id===id&&r.action!=='ignore'),top=uses('gfsi_top'),accel=uses('rev_accel'),season=uses('season'),hurt=uses('season_hurt');
    const date=(strategy.registeredAt||strategy.startDate).slice(0,10);
    // 后来加的规则各在哪天登记；最后加的一条就是这个版本的登记日期。
    const added=[top&&['GFSI 顶底规则','2026-12-25'],accel&&['加速灯','2026-12-26'],season&&['财报季灯','2026-12-26'],hurt&&['受伤做空',date]].filter(Boolean);
    const when=added.map(([label,day],i)=>`${label}在 ${i===added.length-1?date:day}`).join('、')+' 登记',later=added.slice(top?1:0).map(([label])=>'、'+label).join('');
    const revision=['何时',[accel?'加仓':'',season||hurt?'在空仓日做空':'','暂停熊市闸门'].filter(Boolean).join('、何时')].join('');
    if(!e)return {
      tag:'单套参数',
      card:'一套信号参数，直接按规则结果持仓。',
      lead:'一套信号参数，直接按规则结果持仓。跟踪持仓、调仓信号和历史净值。',
      description:`查看 ${name} 策略的目标持仓、调仓依据和历史回测。`,
      signals:`最优拟合与 CCC 利差决定常态仓位和风控；GFSI 给出底和顶，VIX 期限结构给出抄底时点，盈利修正决定${revision}。`,
      scope:'',
      reasons:'按策略优先级解释',
      forward:`以 2026-10-22 收盘净值为 1，按当前策略规则续算。虚线表示样本外回放；◇ 表示当日收盘调仓。${added.length?`${when}，此前的走势当时已经看得到，不算独立检验。`:''}`,
      history:'使用每日复权收盘行情，以持有 QQQ 为基准。',
      annotation:'',
      caveat:'策略参数和信号设计参考过历史数据，2007–16 年仅作为半样本外区间。历史回测不保证未来表现。',
    };
    return {
      tag:`16 套平均 × ${num(e.scale)}`,
      card:`Exeter 的稳健版：16 套相近的信号参数各算一个目标，取平均后仓位乘 ${num(e.scale)}。`,
      lead:`Exeter 的稳健版。16 套相近的信号参数各按同一份规则算出目标，等权平均，再乘 ${num(e.scale)}，其余持有 BIL${4*e.scale>3+1e-9?'；仓位超过 3 倍的日子要融资':''}。`,
      description:`查看 ${name} 策略的目标持仓、16 套参数的分布和历史回测。`,
      signals:`${name} 与 Exeter 读同一批上游数据，但用 16 套不同的门槛各判断一次，再把 16 个目标平均。`,
      scope:`下方读数和“已触发／未触发”按上游模型的现用门槛显示，也就是 Exeter 用的那一套。${name} 的 16 套门槛分布在它附近，所以某一套可能更早或更晚触发。${e.gfsi==='published'?'GFSI 的底和顶、':''}盈利修正、BB 利差、动量选品和策略规则对 16 套都一样。`,
      reasons:'按 16 套的分布解释',
      forward:`以 2026-10-22 收盘净值为 1，与 Exeter 起点相同。虚线表示样本外回放；◇ 表示当日收盘调仓。${added.length?`16 套参数在 2026-12-22 抽取，${when}`:`16 套参数在 ${date} 才抽取和登记`}，此前的走势当时已经看得到，不算独立检验。`,
      history:`使用每日复权收盘行情，以持有 QQQ 为基准。每天分别计算 16 套目标，平均后乘 ${num(e.scale)}，再平衡带 ${band} 个百分点。`,
      annotation:`图中的模型信号按上游现用门槛标出；${name} 的 16 套门槛各不相同，实际触发日可能前后错开。`,
      caveat:`16 套参数取自 Exeter 现用参数附近，在 ${added.length?'2026-12-22':date} 随机抽取后固定，没有按回测挑选。但策略规则${top?'、GFSI 顶底':''}${later}和参数中心都参考过历史数据，整段回测仍不是样本外结果。历史回测不保证未来表现。`,
    };
  }
  // 最新目标里，状态以 prefix 开头的有几套。
  const count=(point,prefix)=>members(point).filter(g=>g.state.startsWith(prefix)).reduce((n,g)=>n+g.members.length,0);
  const groupRows=ensemble=>ensemble.groups.map(g=>({count:g.members.length,exposure:times(g.exposure),state:g.state}));
  const RULE={red:'实心红点',red_ad:'空心红点',blue:'实心蓝点',yellow:'黄点预警',ccc_top:'CCC 见顶预警',ccc_stress:'CCC 极端压力',ccc_above:'CCC 高于 200 日线',triangle:'vix反转',gfsi:'GFSI 抄底',gfsi_top:'GFSI 顶',rev_accel:'加速灯',season:'财报季灯',season_hurt:'受伤做空'};
  const STATE_RULE=[[/^GFSI 顶/,'gfsi_top'],[/^GFSI/,'gfsi'],[/^vix反转/,'triangle'],[/^实心红点/,'red'],[/^空心红点/,'red_ad'],[/^实心蓝点/,'blue'],[/^黄点/,'yellow'],[/^CCC 见顶/,'ccc_top'],[/^信用压力/,'ccc_stress'],[/^利差高于/,'ccc_above'],[/^加速灯/,'rev_accel']];
  // 每套在一个目标里的依据。早先写入账本的点没有 members，只能从状态文字还原规则、闸门和封顶。
  function facts(e){
    if(e.members)return e.members;
    const list=[];
    for(const g of e.groups){
      const gate=/熊市闸门×([\d.]+)/.exec(g.state)?.[1],rule=STATE_RULE.find(([p])=>p.test(g.state))?.[1]??null;
      for(const m of g.members)list[m-1]={x:g.exposure,rule,...(/^熊市闸门/.test(g.state)?{gate:0}:gate?{gate:Number(gate)}:{}),
        ...(/GFSI限高/.test(g.state)?{cap:'above'}:/CCC压力位/.test(g.state)?{cap:'stress'}:{})};
    }
    return list;
  }
  const VOTES={trend:'200 日线',ma:'收盘与均线',monthly:'月线',momentum:'动量'};
  const move=(a,b,unit='')=>Number.isFinite(a)&&Number.isFinite(b)?`${num(a)}${unit} → ${num(b)}${unit}`:'';
  const note=text=>text?`（${text}）`:'';
  const BOTTOM=['gfsi','triangle','blue'],FLAT=['red','red_ad','yellow','gfsi_top'];
  // 财报季灯和受伤做空只把空仓换成做空：flat 记着原本让它空仓的那条规则（熊市闸门归零时为 null）。
  const SHORT=['season','season_hurt'],under=x=>SHORT.includes(x.rule)?{...x,rule:x.flat??null,x:0}:x;
  // 改按哪条规则执行时，仓位是什么性质。
  const role=(a,b)=>b.rule===null?'恢复常态仓位':b.rule==='rev_accel'?'改按加速灯目标':FLAT.includes(b.rule)?'转为空仓':b.rule==='blue'?'转为蓝点分批建仓':BOTTOM.includes(b.rule)?'转为抄底仓位'
    :FLAT.includes(a.rule)?'由空仓恢复部分仓位':/^ccc/.test(a.rule??'')?(b.x>a.x?'减仓放宽':'减仓加重'):'转为减仓';
  // 一套从依据 a 变到依据 b 的直接原因：key 相同的归为同一件事。s、t 是两个信号日的共用读数。
  function why(a,b,s={},t={}){
    const was=SHORT.includes(a.rule),now=SHORT.includes(b.rule);
    if(was&&now&&a.rule!==b.rule)return {...why(under(a),under(b),s,t),act:b.x<a.x?'加大做空倍数':'减小做空倍数'};
    if(was!==now){
      const reading=t.season?`${t.season.month} 灯${t.season.on?'亮':'灭'}`:'',stillDark=s.season?.on===false&&t.season?.on===false;
      // 灯一直灭着时，变的是空仓的原因：受伤做空不管红点清的仓。
      if((now?a:b).x===0&&!stillDark)return now?{key:'start:'+b.rule,title:'财报季灯转灭',reading,act:'由空仓改为做空'}:{key:'end:'+a.rule,title:'财报季灯转亮',reading,act:'平掉空头，回到空仓'};
      const w=why(under(a),under(b),s,t);   // 先说是什么让它空仓（或不再空仓），再说灯
      return {...w,act:now?'转为做空（财报季灯灭）':'平掉空头，'+w.act};
    }
    const pct=move(s.percentile,t.percentile),stress=pct?`CCC 分位 ${pct}`:'',vol=Number.isFinite(s.vol)&&Number.isFinite(t.vol)?move(s.vol*100,t.vol*100,'%'):'';
    // 各套的均线长度不同：现用口径的读数与这套的判断不一致时，不列数字。
    const line=above=>Number.isFinite(t.spread)&&Number.isFinite(t.ma200)&&(t.spread>t.ma200)===above?`利差 ${num(t.spread)}%，200 日线 ${num(t.ma200)}%`:'';
    const has=(x,id)=>x.active?x.active.includes(id):x.rule===id;
    const lit=t.accel?`周报 ${t.accel.reportDate}：13 周纯修正 +${num(t.accel.x13)}%，8 周二阶导 +${num(t.accel.a8)}%`:'';
    const ended=rule=>rule==='ccc_stress'?{title:'CCC 极端压力解除',reading:stress}
      :rule==='ccc_above'?(t.bbConfirmed===false?{title:'BB 利差不再确认 CCC 高于 200 日线'}:{title:'CCC 利差回到 200 日线以下',reading:line(false)})
      :rule==='yellow'?{title:'黄点锁定解除',reading:b.unlock?.[1]?.replace(/，永久解除本次黄点锁定/,'').replace(/-?\d+\.\d{3,}/g,num)??''}
      :rule==='rev_accel'?{title:'加速灯熄灭'}:{title:`${RULE[rule]}有效期结束`,date:a.date};
    const started=rule=>rule==='ccc_stress'?{title:'CCC 进入极端压力',reading:stress}
      :rule==='ccc_above'?{title:'CCC 利差高于 200 日线',reading:line(true)}:rule==='rev_accel'?{title:'加速灯亮起',reading:lit}:{title:`${RULE[rule]}触发`,date:b.date};
    const switched=s.asset&&t.asset&&s.asset!==t.asset?`动量选品由 ${s.asset} 换成 ${t.asset}，`:'';
    if(a.rule!==b.rule){
      if(b.rule!==null&&!has(a,b.rule))return {key:'start:'+b.rule,...started(b.rule),act:role(a,b)};
      if(a.rule!==null&&!has(b,a.rule))return {key:'end:'+a.rule,...ended(a.rule),act:role(a,b)};
      return {key:'compare',title:'蓝点分批目标与当日配置谁高谁低变了',act:role(a,b)};
    }
    if(a.stack!==b.stack){
      if(b.stack)return {key:'stack:on',title:`CCC 见顶预警与${RULE[b.stack]}同时成立`,act:'叠加减仓'};
      return {key:'stack:off',...(has(b,a.stack)?{title:'CCC 见顶预警不再与信用状态叠加'}:ended(a.stack)),act:'取消叠加减仓'};
    }
    if(a.cap&&!b.cap){
      if(b.released)return {key:'cap:release',title:'BB 利差回落且 QQQ 站上 10 日均线',reading:Number.isFinite(t.bb)&&Number.isFinite(t.bbMa10)?`BB ${num(t.bb)}%，10 日均线 ${num(t.bbMa10)}%`:'',act:'解除波动率封顶'};
      return a.cap==='stress'&&b.active&&!has(b,'ccc_stress')?{key:'cap:off',...ended('ccc_stress'),act:'解除波动率封顶'}:{key:'cap:lift',title:'波动率封顶不再生效',act:'解除波动率封顶'};
    }
    if(!a.cap&&b.cap){
      if(a.released)return {key:'cap:back',title:[t.bbFalling===false?'BB 利差不再回落':'',t.aboveMa10===false?'QQQ 跌回 10 日均线下':''].filter(Boolean).join('，')||'提前解除封顶的条件不再满足',act:'恢复波动率封顶'};
      if(b.cap==='above')return {key:'cap:above',...started('ccc_above'),act:'受波动率封顶'};
      return a.active&&!has(a,'ccc_stress')?{key:'cap:on',...started('ccc_stress'),act:'受波动率封顶'}:{key:'cap:bind',title:'目标超过波动率上限',act:'受波动率封顶'};
    }
    if(a.cap&&b.cap)return {key:'vol',title:`QQQ 10 日波动率${b.x>a.x?'下降':'上升'}`,reading:vol,act:`上限${b.x>a.x?'放宽':'收紧'}`};
    const gated=(a.gate??null)!==(b.gate??null);
    if(a.limit!==b.limit)return {key:'limit',title:b.limit===undefined?`${switched}高倍 ETF 恢复可用`:b.limit>0?`${switched}当时流动性达标的 ${t.asset??''} 多头 ETF 只能做到 ${num(b.limit)}×`:`${switched}当时没有流动性达标的 ${t.asset??''} 多头 ETF`,
      reading:gated?`同时熊市闸门乘数 ${num(a.gate??1)} → ${num(b.gate??1)}`:'',act:b.limit===undefined?'不再受限':b.limit>0?'目标受限':'转为 BIL'};
    if(gated){
      const votes=s.votes&&t.votes?Object.keys(VOTES).filter(k=>s.votes[k]!==t.votes[k]).map(k=>`${VOTES[k]}看多 ${s.votes[k]} → ${t.votes[k]}`).join('，'):'';
      return {key:'gate',title:b.gate===undefined&&t.gateOff?'盈利修正零点触发，熊市闸门暂停':b.gate===undefined?'熊市闸门解除':`熊市闸门乘数 ${num(a.gate??1)} → ${num(b.gate)}`,reading:votes,act:`随之${b.x>a.x?'上调':'下调'}`};
    }
    if(a.blue!==b.blue&&b.blue!==undefined)return {key:'blue',title:`实心蓝点天数${b.blue>a.blue?'增加':'减少'}`,act:`分批${b.x>a.x?'加仓':'减仓'}`};
    return {key:'other',title:`${b.rule===null?'常态':RULE[b.rule]}的目标调整`,act:'随之调整'};
  }
  // 目标没变的一套现在处于什么状态。
  const keeps=b=>SHORT.includes(b.rule)?`按${RULE[b.rule]}${b.rule==='season'?'':'规则'}做空 ${num(-b.x)}×`:FLAT.includes(b.rule)?`因${RULE[b.rule]}空仓`:`${b.rule===null?'按常态持有':b.rule==='blue'?'按蓝点分批持有':b.rule==='rev_accel'?'按加速灯持有':BOTTOM.includes(b.rule)?'继续抄底':`因${RULE[b.rule]}减仓`}${b.cap?'但仍封顶':''} ${num(b.x)}×`;
  // 两个目标之间发生了哪几件事，每件事影响几套、把平均值拉动多少；按影响从大到小排。
  function causes(before,after){
    if(!before||!after)return null;
    const A=facts(before),B=facts(after),n=after.count,groups=new Map();
    const kept=new Map();
    let same=0;
    B.forEach((b,i)=>{
      const a=A[i],delta=b.x-a.x,still=Math.abs(delta)<1e-9;
      // 抄底信号重新触发时目标不变，但会不看再平衡带、直接调到目标。
      const again=still&&['gfsi','triangle'].includes(b.rule)&&a.date&&b.date&&a.date!==b.date;
      if(still&&!again){same++;const k=keeps(b);kept.set(k,(kept.get(k)??0)+1);return;}
      const w=again?{key:'again:'+b.rule,title:`${RULE[b.rule]}再次触发`,date:b.date,act:'目标不变，直接调到目标'}:why(a,b,before.shared,after.shared);
      // 进出加速灯的那几套不看再平衡带。
      w.attack=(a.rule==='rev_accel')!==(b.rule==='rev_accel');
      const g=groups.get(w.title)??{title:w.title,again,items:[],effect:0};
      g.items.push({...w,from:a.x,to:b.x,delta:delta/n});g.effect+=delta/n;groups.set(w.title,g);
    });
    // 事情发生后，16 套里各有几套处在这种状态。
    const total=test=>B.filter(test).length,capped=total(b=>b.cap),free=total(b=>!b.cap&&BOTTOM.includes(b.rule));
    const tally=keys=>{
      const cap=keys.find(k=>k.startsWith('cap:'));
      if(cap)return !capped?`目前 ${free} 套都不受封顶`:!free?`目前共 ${capped} 套封顶`
        :/off|release|lift/.test(cap)?`目前共 ${free} 套不受封顶，${capped} 套仍封顶`:`目前共 ${capped} 套封顶，${free} 套不受封顶`;
      const [kind,rule]=keys[0].split(':'),k=total(b=>b.rule===rule||(SHORT.includes(b.rule)&&b.flat===rule));
      return kind==='start'?`目前共 ${k} 套`:kind==='end'&&k?`另有 ${k} 套未结束`:'';
    };
    const uniq=list=>[...new Set(list.filter(Boolean))].sort(),bySize=(p,q)=>Math.abs(q.effect)-Math.abs(p.effect)||q.count-p.count;
    const list=[...groups.values()].map(({title,again,items,effect})=>{
      const dates=uniq(items.map(x=>x.date)),readings=uniq(items.map(x=>x.reading));
      const parts=uniq(items.map(x=>x.act)).map(act=>{
        const own=items.filter(x=>x.act===act),from=uniq(own.map(x=>times(x.from))),to=uniq(own.map(x=>times(x.to)));
        return {act,count:own.length,effect:own.reduce((k,x)=>k+x.delta,0),range:!again&&from.length===1&&to.length===1?`${from[0]} → ${to[0]}`:''};
      }).sort(bySize);
      return {title,again,effect,count:items.length,parts,fresh:/^(start|end|cap)/.test(items[0].key),still:items[0].key==='vol',attack:items.some(x=>x.attack),
        reading:dates.length?`信号日 ${dates[0]}${dates.length>1?` 至 ${dates.at(-1)}`:''}`:readings.length===1?readings[0]:'',tally:tally(items.map(x=>x.key))};
    }).sort(bySize);
    const [p,q]=[before.shared?.asset,after.shared?.asset];
    const rest=same?`${list.length?'其余 ':''}${same} 套目标没变：${[...kept].sort((x,y)=>y[1]-x[1]).map(([k,v])=>`${v} 套${k}`).join('，')}。`:'';
    return {before:before.mean,after:after.mean,list,same,rest,asset:p&&q&&p!==q?`动量选品由 ${p} 换成 ${q}，多头标的随之更换`:''};
  }
  const effect=x=>Math.abs(x)<.005?'对平均的影响不到 0.01×':`平均 ${x>0?'+':'−'}${num(Math.abs(x))}×`;
  // brief 用于表格：省去读数和单套倍数。
  function causeText(c,brief=false){
    const lead=c.still?'仍封顶的 ':c.fresh?'新增 ':'';
    const parts=c.parts.map((x,i)=>`${i?'':lead}${x.count} 套${x.act}${!brief&&x.range?`（${x.range}）`:''}`).join('，');
    return `${c.title}${brief?'':note(c.reading)}：${parts}${c.again?'':`，${c.parts.length>1?'合计':''}${effect(c.effect)}`}${c.tally?`；${c.tally}`:''}`;
  }
  // 一句话版：平均值怎么变，再列原因。limit 限制列几条，其余合并成一句。
  function change(before,after,limit=Infinity){
    const c=causes(before,after);
    if(!c||!c.list.length)return c?.asset?c.asset+'，16 套的目标倍数没有变':'';
    const shown=c.list.slice(0,limit),rest=c.list.slice(limit);
    return `平均 ${num(c.before)}× → ${num(c.after)}×。${c.asset?c.asset+'。':''}${shown.map(x=>causeText(x,true)).join('。')}${rest.length?`。其他原因合计 ${rest.reduce((k,x)=>k+x.count,0)} 套，${effect(rest.reduce((k,x)=>k+x.effect,0))}`:''}`;
  }
  const PARAMS=[['红点',[['red_q','实心红点：温度分位门槛（%）'],['red_win','实心红点：分位窗口（交易日）'],['redad_q','空心红点：温度分位门槛（%）'],['redad_win','空心红点：分位窗口（交易日）'],['red_persist','红点：连续天数']]],
    ['蓝点',[['blue_th','蓝点温度上限'],['blue_vix','VIX 下限']]],
    ['黄点',[['tdc_th','TDC 门槛'],['tdc_persist','TDC 连续天数'],['tdc_ddhi','距一年高点跌幅：起（%）'],['tdc_ddlo','距一年高点跌幅：止（%）'],['tdc_rearm','TDC 重新就绪线']]],
    ['CCC 利差',[['ccc_pct','压力分位门槛'],['ccc_pctwin','分位窗口（交易日）'],['ccc_mascale','200 日均线长度倍数'],['ccc_near','见顶预警：离高点多近（%）'],['ccc_cool','见顶预警：冷却天数']]],
    ['GFSI',[['gf_p','压力分位门槛'],['gf_r','20 日跌幅门槛（%）'],['gf_look','分位回看天数'],['gf_ma','趋势均线（交易日）'],['gf_slope','均线斜率天数'],['gf_cool','冷却天数']]]];
  const SETS='16 套是同一份规则配 16 组略有不同的信号门槛，所以往往先后触发。';
  root.StrategyCopy=Object.freeze({of,SETS,count,groupRows,change,causes,causeText,num,PARAMS});
})(typeof window!=='undefined'?window:globalThis);
