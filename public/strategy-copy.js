// 页面上随所选策略切换的文字。只看登记配置：带 ensemble 的是多套平均（Exeter-River），否则是单套（Exeter）。
(function(root){
  'use strict';
  const num=n=>String(Number(Number(n).toFixed(2)));
  const members=point=>point?.ensemble?.groups??[];
  function of(strategy){
    const c=strategy.configSnapshot,name=strategy.name,e=c.ensemble,band=num(c.band*100);
    const date=(strategy.registeredAt||strategy.startDate).slice(0,10);
    if(!e)return {
      tag:'单套参数',
      card:'一套信号参数，直接按规则结果持仓。',
      lead:'一套信号参数，直接按规则结果持仓。跟踪持仓、调仓信号和历史净值。',
      description:`查看 ${name} 策略的目标持仓、调仓依据和历史回测。`,
      signals:'最优拟合与 CCC 利差决定常态仓位和风控；GFSI、VIX 期限结构与盈利修正给出抄底和解除闸门的时点。',
      scope:'',
      reasons:'按策略优先级解释',
      forward:`以 2026-10-22 收盘净值为 1，按当前策略规则续算。虚线表示样本外回放；◇ 表示当日收盘调仓。`,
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
      scope:`下方读数和“已触发／未触发”按上游模型的现用门槛显示，也就是 Exeter 用的那一套。${name} 的 16 套门槛分布在它附近，所以某一套可能更早或更晚触发。盈利修正、BB 利差、动量选品和策略规则对 16 套都一样。`,
      reasons:'按 16 套的分布解释',
      forward:`以 2026-10-22 收盘净值为 1，与 Exeter 起点相同。虚线表示样本外回放；◇ 表示当日收盘调仓。16 套参数在 ${date} 才抽取和登记，此前的走势当时已经看得到，不算独立检验。`,
      history:`使用每日复权收盘行情，以持有 QQQ 为基准。每天分别计算 16 套目标，平均后乘 ${num(e.scale)}，再平衡带 ${band} 个百分点。`,
      annotation:`图中的模型信号按上游现用门槛标出；${name} 的 16 套门槛各不相同，实际触发日可能前后错开。`,
      caveat:`16 套参数取自 Exeter 现用参数附近，在 ${date} 随机抽取后固定，没有按回测挑选。但策略规则和参数中心都参考过历史数据，整段回测仍不是样本外结果。历史回测不保证未来表现。`,
    };
  }
  // 最新目标里，状态以 prefix 开头的有几套。
  const count=(point,prefix)=>members(point).filter(g=>g.state.startsWith(prefix)).reduce((n,g)=>n+g.members.length,0);
  const groupRows=ensemble=>ensemble.groups.map(g=>({count:g.members.length,exposure:num(g.exposure)+'×',state:g.state,members:g.members.join('、')}));
  const RULE={red:'实心红点',red_ad:'空心红点',blue:'实心蓝点',yellow:'黄点预警',ccc_top:'CCC 见顶预警',ccc_stress:'CCC 极端压力',ccc_above:'CCC 高于 200 日线',triangle:'vix反转',gfsi:'GFSI 抄底'};
  const STATE_RULE=[[/^GFSI/,'gfsi'],[/^vix反转/,'triangle'],[/^实心红点/,'red'],[/^空心红点/,'red_ad'],[/^实心蓝点/,'blue'],[/^黄点/,'yellow'],[/^CCC 见顶/,'ccc_top'],[/^信用压力/,'ccc_stress'],[/^利差高于/,'ccc_above']];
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
  // 一套从依据 a 变到依据 b 的原因。s、t 是两个信号日的共用读数。
  function why(a,b,s={},t={}){
    const pct=move(s.percentile,t.percentile),reading=pct?`CCC 分位 ${pct}`:'';
    // 各套的均线长度不同：现用口径的读数与这套的判断不一致时，不列数字，直接说明。
    const line=above=>!Number.isFinite(t.spread)||!Number.isFinite(t.ma200)?'':(t.spread>t.ma200)===above?`利差 ${num(t.spread)}%，200 日线 ${num(t.ma200)}%`:'按这几套自己的均线长度';
    const has=(x,id)=>x.active?x.active.includes(id):x.rule===id;
    const stressEnded=()=>`CCC 极端压力解除${note(reading)}`;
    const ended=(rule=a.rule)=>{
      switch(rule){
        case 'ccc_stress':return stressEnded();
        case 'ccc_above':return t.bbConfirmed===false?'BB 利差低于自己的 200 日线，不再确认 CCC 高于 200 日线':`CCC 利差回到 200 日线以下${note(line(false))}`;
        case 'yellow':return `黄点锁定解除${note(b.unlock?.[1]?.replace(/-?\d+\.\d{3,}/g,num)??'')}`;
        case null:return '';
        default:return `${RULE[rule]}有效期结束${note(a.date?`信号日 ${a.date}`:'')}`;
      }
    };
    const started=()=>{
      switch(b.rule){
        case 'ccc_stress':return `CCC 进入极端压力${note(reading)}`;
        case 'ccc_above':return `CCC 利差高于 200 日线${note(line(true))}`;
        case null:return '';
        default:return `${RULE[b.rule]}触发${note(b.date?`信号日 ${b.date}`:'')}`;
      }
    };
    const gateText=()=>{
      const votes=s.votes&&t.votes?Object.keys(VOTES).filter(k=>s.votes[k]!==t.votes[k]).map(k=>`${VOTES[k]}看多 ${s.votes[k]} → ${t.votes[k]}`).join('，'):'';
      if(a.gate!==undefined&&b.gate===undefined)return t.gateOff?'盈利修正零点触发，熊市闸门暂停':`熊市闸门解除${note(votes)}`;
      return `熊市闸门乘数 ${num(a.gate??1)} → ${num(b.gate)}${note(votes)}`;
    };
    const switched=s.asset&&t.asset&&s.asset!==t.asset?`动量选品由 ${s.asset} 换成 ${t.asset}，`:'';
    const limitText=()=>b.limit===undefined?`${switched}可用的高倍 ETF 恢复，目标不再受限`
      :b.limit>0?`${switched}当时流动性达标的 ${t.asset??''} 多头 ETF 只能做到 ${num(b.limit)}×`:`${switched}当时没有流动性达标的 ${t.asset??''} 多头 ETF，转为 BIL`;
    const parts=[];
    if(a.rule!==b.rule||a.stack!==b.stack){
      const gone=a.rule!==null&&!has(b,a.rule),fresh=b.rule!==null&&!has(a,b.rule);
      if(gone)parts.push(ended());
      if(fresh)parts.push(started());
      if(a.rule===b.rule)parts.push(b.stack?`CCC 见顶预警与${RULE[b.stack]}叠加减仓`:`${has(b,a.stack)?'':ended(a.stack)+'，'}不再与 CCC 见顶预警叠加减仓`);
      else if(!gone&&!fresh&&a.active&&b.active)parts.push('蓝点分批目标与当日配置谁高谁低变了');
      if(a.rule!==b.rule)parts.push(b.rule===null?'恢复常态仓位':fresh?(gone||a.rule===null?'':`优先于 ${RULE[a.rule]}`):`改按 ${RULE[b.rule]}执行`);
      if(b.cap)parts.push(`${b.cap==='above'?'因 CCC 已高于 200 日线，':''}按波动率封顶${note(Number.isFinite(t.vol)?`QQQ 10 日波动率 ${num(t.vol*100)}%`:'')}`);
      if(b.gate!==undefined)parts.push(`再乘熊市闸门 ${num(b.gate)}`);
      if(b.limit!==undefined)parts.push(limitText());
      return parts.filter(Boolean).join('，');
    }
    if(a.cap&&!b.cap){
      if(b.released)parts.push(`BB 利差回落${note(Number.isFinite(t.bb)&&Number.isFinite(t.bbMa10)?`${num(t.bb)}%，低于 10 日均线 ${num(t.bbMa10)}%`:'')}且 QQQ 收盘站上 10 日均线，波动率封顶解除`);
      else if(a.cap==='stress'&&b.active&&!has(b,'ccc_stress'))parts.push(`${stressEnded()}，波动率封顶随之撤销`);
      else parts.push('波动率封顶撤销');
    }else if(!a.cap&&b.cap){
      if(a.released){
        const lost=[t.bbFalling===false?'BB 利差不再回落':'',t.aboveMa10===false?'QQQ 收盘跌回 10 日均线下':''].filter(Boolean).join('，');
        parts.push(`${lost||'解除条件不再满足'}，波动率封顶恢复`);
      }else parts.push(b.cap==='above'?`CCC 利差高于 200 日线${note(line(true))}，开始按波动率封顶`:a.active&&!has(a,'ccc_stress')?`CCC 进入极端压力${note(reading)}，开始按波动率封顶`:'开始按波动率封顶');
    }else if(a.cap&&b.cap&&Math.abs(a.x-b.x)>1e-9){
      const vol=Number.isFinite(s.vol)&&Number.isFinite(t.vol)?move(s.vol*100,t.vol*100,'%'):'';
      parts.push(`QQQ 10 日波动率${vol?` ${vol}`:b.x>a.x?'下降':'上升'}，封顶${b.x>a.x?'放宽':'收紧'}`);
    }
    if((a.gate??null)!==(b.gate??null))parts.push(gateText());
    if(a.blue!==undefined&&b.blue!==undefined&&a.blue!==b.blue)parts.push(`实心蓝点天数 ${a.blue} → ${b.blue}，分批仓位随之调整`);
    if(a.limit!==b.limit)parts.push(limitText());
    return parts.join('，')||`${b.rule===null?'常态':RULE[b.rule]}的目标调整`;
  }
  // 两个目标之间，16 套为什么变：原因相同的归为一条，按对平均值的影响从大到小排。
  function causes(before,after){
    if(!before||!after)return null;
    const A=facts(before),B=facts(after),n=after.count,list=[],same=[];
    B.forEach((b,i)=>{
      const a=A[i],delta=b.x-a.x;
      // 抄底信号重新触发时目标不变，但会不看再平衡带、直接调到目标。
      const again=Math.abs(delta)<1e-9&&['gfsi','triangle'].includes(b.rule)&&a.date&&b.date&&a.date!==b.date;
      if(Math.abs(delta)<1e-9&&!again){same.push(i+1);return;}
      const text=again?`${RULE[b.rule]}再次触发（信号日 ${b.date}），目标不变，直接调到目标`:why(a,b,before.shared,after.shared);
      const sign=Math.sign(again?0:delta),hit=list.find(c=>c.text===text&&c.sign===sign);
      if(hit){hit.members.push(i+1);hit.from.push(a.x);hit.to.push(b.x);hit.effect+=delta/n;}
      else list.push({text,sign,members:[i+1],from:[a.x],to:[b.x],effect:delta/n});
    });
    list.sort((p,q)=>Math.abs(q.effect)-Math.abs(p.effect)||q.members.length-p.members.length);
    const [p,q]=[before.shared?.asset,after.shared?.asset];
    return {before:before.mean,after:after.mean,list,same,asset:p&&q&&p!==q?`动量选品由 ${p} 换成 ${q}，各套的多头标的一起更换`:''};
  }
  const span=values=>{const lo=num(Math.min(...values)),hi=num(Math.max(...values));return lo===hi?lo+'×':`${lo}–${hi}×`;};
  const effect=c=>Math.abs(c.effect)<.005?'平均变动不到 0.01×':`平均 ${c.effect>0?'+':'−'}${num(Math.abs(c.effect))}×`;
  const causeText=c=>`${c.members.length} 套${c.sign>0?'加仓':c.sign<0?'减仓':''}：${c.text}${c.sign?`，${span(c.from)} → ${span(c.to)}，${effect(c)}`:''}`;
  // 一句话版：平均值怎么变，再列原因。limit 限制列几条，其余合并成一句。
  function change(before,after,limit=Infinity){
    const c=causes(before,after);
    if(!c||!c.list.length)return c?.asset?c.asset+'，16 套的目标倍数没有变':'';
    const shown=c.list.slice(0,limit),rest=c.list.slice(limit);
    return `16 套平均 ${num(c.before)}× → ${num(c.after)}×。${c.asset?c.asset+'。':''}${shown.map(causeText).join('；')}${rest.length?`；另有 ${rest.reduce((k,x)=>k+x.members.length,0)} 套因其他原因变动，${effect({effect:rest.reduce((k,x)=>k+x.effect,0)})}`:''}`;
  }
  const PARAMS=[['红点',[['red_q','实心红点：温度分位门槛（%）'],['red_win','实心红点：分位窗口（交易日）'],['redad_q','空心红点：温度分位门槛（%）'],['redad_win','空心红点：分位窗口（交易日）'],['red_persist','红点：连续天数']]],
    ['蓝点',[['blue_th','蓝点温度上限'],['blue_vix','VIX 下限']]],
    ['黄点',[['tdc_th','TDC 门槛'],['tdc_persist','TDC 连续天数'],['tdc_ddhi','距一年高点跌幅：起（%）'],['tdc_ddlo','距一年高点跌幅：止（%）'],['tdc_rearm','TDC 重新就绪线']]],
    ['CCC 利差',[['ccc_pct','压力分位门槛'],['ccc_pctwin','分位窗口（交易日）'],['ccc_mascale','200 日均线长度倍数'],['ccc_near','见顶预警：离高点多近（%）'],['ccc_cool','见顶预警：冷却天数']]],
    ['GFSI',[['gf_p','压力分位门槛'],['gf_r','20 日跌幅门槛（%）'],['gf_look','分位回看天数'],['gf_ma','趋势均线（交易日）'],['gf_slope','均线斜率天数'],['gf_cool','冷却天数']]]];
  root.StrategyCopy=Object.freeze({of,count,groupRows,change,causes,causeText,num,PARAMS});
})(typeof window!=='undefined'?window:globalThis);
