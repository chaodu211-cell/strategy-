// 把每日持仓依据（引擎输出的整句文本）整理成：结论 → 敞口链条 → 决定仓位的规则 / 未采用 / 背景状态。
// 供「策略样本外检验」使用；文本格式见 custom-backtest.js 与 lib/live-engine.js 的 reasons。
(function(root){
  'use strict';
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const LEVERAGE={QQQ:1,SOXX:1,QLD:2,USD:2,TQQQ:3,SOXL:3,PSQ:-1,SQQQ:-3};
  const num=n=>Number(n).toFixed(2).replace(/\.?0+$/,'');
  const tidy=t=>String(t||'').replace(/(-?\d+\.\d{3,})(%|×)?/g,(m,n,u='')=>num(n)+u).replace(/\s+/g,' ').trim();
  const first=t=>String(t||'').split(/(?<=。)/)[0];
  function exposure(weights){
    let x=0,soxx=false;
    for(const [k,w] of Object.entries(weights||{})){const s=k.replace(/^SYN_/,'');if(LEVERAGE[s]===undefined)continue;x+=w*LEVERAGE[s];if(['SOXX','USD','SOXL'].includes(s)&&w>1e-9)soxx=true;}
    return {value:x,underlying:soxx?'半导体':'纳指'};
  }
  const weightText=w=>Object.entries(w||{}).filter(([,v])=>Math.abs(v)>1e-8).map(([k,v])=>`${k==='BIL'&&v<0?'融资负债':k} ${(Math.abs(v)*100).toFixed(1)}%`).join(' + ')||'BIL 100%';
  const card=(title,body,tag='',cls='')=>`<div class="px-rule ${cls}"><h5>${esc(title)}${tag?`<span class="${['基准','常态'].includes(tag)?'neutral':''}">${esc(tag)}</span>`:''}</h5>${body?`<p>${esc(body)}</p>`:''}</div>`;
  const group=(title,html)=>html?`<p class="px-group">${esc(title)}</p>${html}`:'';
  const chain=nodes=>`<div class="px-chain">${nodes.map((n,i)=>`${i?'<span class="px-arrow">→</span>':''}<span class="px-node${n.held?' held':i===nodes.length-1&&nodes.length>1?' final':''}"><small>${esc(n.label)}</small><b>${esc(n.value)}</b></span>`).join('')}</div>`;



  // 收盘调仓前（当日价格变动后）的估算权重：组合为单一 ETF + BIL 时，用当日净值变化反推该 ETF 涨跌幅。
  function preTrade(point,previous){
    if(!previous)return null;
    const eq=Object.entries(previous.weights||{}).filter(([k,w])=>k!=='BIL'&&Math.abs(w)>1e-9);
    if(eq.length!==1||!(previous.nav>0))return null;
    const [symbol,w]=eq[0],g=point.nav/previous.nav,ret=(g-1)/w,after=w*(1+ret)/g;
    return {symbol,ret,weights:{[symbol]:after,BIL:1-after},gap:(point.weights?.[symbol]??0)-after};
  }
  // 仓位变动分类：按调仓前（估算）到调仓后的底层敞口判断。空头按仓位大小算，做空加大也是加仓。
  const MOVES=Object.freeze({add:{label:'加仓',color:'#2f6f9f'},reduce:{label:'减仓',color:'#c48a10'},flat:{label:'清仓',color:'#9c2f3f'},swap:{label:'换仓',color:'#5f6f66'}});
  function move(point,previous){
    if(!point.rebalanced||!previous)return null;
    const before=(preTrade(point,previous)??previous).weights,a=exposure(before).value,b=exposure(point.weights).value,zero=x=>Math.abs(x)<1e-6;
    const held=w=>Object.entries(w||{}).filter(([k,v])=>k!=='BIL'&&Math.abs(v)>1e-8).map(([k])=>k).sort().join();
    const make=(kind,label=MOVES[kind].label)=>({kind,label});
    if(zero(b))return zero(a)?make('swap','调仓'):make('flat',a<0?'清仓（空头）':'清仓');
    if(a*b<0&&!zero(a))return make('swap',b>0?'空翻多':'多翻空');
    const swapped=!zero(a)&&held(before)!==held(point.weights),d=Math.abs(b)-Math.abs(a);
    if(swapped&&Math.abs(d)<=0.02)return make('swap','换标的');
    if(zero(d))return make('swap','调仓');
    const kind=d>0?'add':'reduce',notes=[b<0&&'空头',swapped&&'换标的'].filter(Boolean).join('，');
    return make(kind,MOVES[kind].label+(notes?`（${notes}）`:''));
  }
  // 图标与历史回测图一致：圈加号、圈减号、向下三角；菱形表示换标的或多空反转。
  function moveShape(kind,x,y){
    const c=MOVES[kind].color;
    if(kind==='flat')return `<path d="M${x-6.5},${y-5.5} h13 l-6.5,12 z" fill="${c}" stroke="#fff" stroke-width="1"/>`;
    if(kind==='swap')return `<path d="M${x},${y-6} l6,6 l-6,6 l-6,-6 z" fill="#fff" stroke="${c}" stroke-width="2"/>`;
    return `<circle cx="${x}" cy="${y}" r="6" fill="#fff" stroke="${c}" stroke-width="1.8"/><path d="M${x-3},${y} h6${kind==='add'?` M${x},${y-3} v6`:''}" fill="none" stroke="${c}" stroke-width="1.8"/>`;
  }
  const moveIcon=kind=>`<svg class="move-icon" viewBox="0 0 16 16" aria-hidden="true">${moveShape(kind,8,8)}</svg>`;
  // 断更时第一条是断更说明，不是规则。
  const ruleReasons=point=>(point.reasons||[]).slice(point.provisional?1:0);
  // 一个点位所执行目标的要点，用于比较两次调仓。
  function describe(point,isCustom){
    const r=ruleReasons(point),all=r.join(' ');
    const cap=/本层前目标 ([\d.]+)× → 最终目标 ([\d.]+)×/.exec(all),vol=/10日年化实现波动率 ([\d.]+)%/.exec(all)?.[1];
    if(isCustom){
      const capOn=cap&&/已限制最终多头/.test(all);
      const head=r.find(t=>/^(GFSI|vix反转|蓝点|实心红点|空心红点|黄点|CCC|信用压力|利差高于|加速灯：|当前无已启用)/.test(t)&&!/^(黄点已于|黄点锁定中|CCC压力位蓝点限制)/.test(t));
      const asset=/动量选品结果 (\w+)/.exec(all)?.[1]||null;
      return {rule:String(point.state||'').split(' · ').filter(x=>x!=='CCC压力位蓝点限制').join(' · ')||'常态',head:head?.split(/[：:]/)[0]||null,
        capped:!!capOn,capAfter:capOn?Number(cap[2]):null,vol:vol?Number(vol):null,asset,target:capOn?Number(cap[2]):null};
    }
    const m=/^常态底层 (\w+)；(?:(.+?)，)?最终敞口 ([\d.]+) 倍/.exec(r[0]||'');
    const conds=(m?.[2]||'').split('、').filter(Boolean).map(c=>({label:c,mult:/命中乘 ([\d.]+)/.exec(r.find(t=>t.startsWith(c+'：'))||'')?.[1]??null}));
    return {asset:m?.[1]||null,conds,target:m?Number(m[3]):null};
  }
  // 断更办法造成的变动：砍半或撤销砍半。
  function outageChange(point,ref){
    const now=point.provisional,was=ref.provisional;
    if(now?.halved&&!was?.halved)return `${now.frozen.filter(x=>['credit','price'].includes(x.id)).map(x=>x.name).join('、')}断更满 5 个信号日，目标砍半`;
    if(!now?.halved&&was?.halved)return '数据恢复，撤销断更减半';
    return '';
  }
  function changeReason(point,ref,{isCustom,band,previous}){
    const outage=outageChange(point,ref.point);
    const a=describe(ref.point,isCustom),b=describe(point,isCustom),why=outage?[outage]:[],pre=preTrade(point,previous);
    const exA=exposure(pre?pre.weights:ref.point.weights).value,exB=exposure(point.weights).value;
    const gapText=pre?`调仓前 ${pre.symbol} 权重约 ${(pre.weights[pre.symbol]*100).toFixed(1)}%（当日 ${pre.symbol} 约 ${pre.ret>=0?'+':''}${(pre.ret*100).toFixed(1)}%），与目标 ${((point.weights?.[pre.symbol]??0)*100).toFixed(1)}% 相差 ${Math.abs(pre.gap*100).toFixed(1)} 个百分点`:'';
    if(a.asset&&b.asset&&a.asset!==b.asset)why.push(`常态底层由 ${a.asset} 换成 ${b.asset}（动量选品）`);
    if(isCustom&&point.ensemble){
      const text=root.StrategyCopy.change(ref.point.ensemble,point.ensemble);
      if(text)why.push(text);
    }else if(isCustom){
      if(a.rule!==b.rule){
        const headText=(point.reasons||[]).find(t=>b.head&&t.startsWith(b.head))||'';
        const sig=/信号日 (\d{4}-\d{2}-\d{2})/.exec(headText)?.[1],pri=/优先级 (\d+)/.exec(headText)?.[1];
        why.push(`主导规则由「${a.rule}」变为「${b.rule}」${sig||pri?`（${[sig?`${b.head} 信号日 ${sig}`:'',pri?`优先级 ${pri}`:''].filter(Boolean).join('，')}）`:''}`);
      }
      else if(a.capped&&b.capped&&Math.abs(a.capAfter-b.capAfter)>1e-6)
        why.push(`仍是 ${b.head||b.rule}，但 CCC 极端压力封顶从 ${num(a.capAfter)}× ${b.capAfter>a.capAfter?'升':'降'}到 ${num(b.capAfter)}×：QQQ 10日波动率由 ${num(a.vol)}% ${b.vol<a.vol?'降':'升'}到 ${num(b.vol)}%（上限 = 50% ÷ 波动率）`);
      else if(a.capped!==b.capped)why.push(b.capped?'CCC 极端压力出现，波动率上限开始生效':'CCC 极端压力解除，波动率上限撤销');
    }else if(a.target!==null&&b.target!==null){
      const la=new Map(a.conds.map(c=>[c.label,c])),lb=new Map(b.conds.map(c=>[c.label,c]));
      const added=b.conds.filter(c=>!la.has(c.label)),removed=a.conds.filter(c=>!lb.has(c.label));
      if(added.length)why.push(`新出现：${added.map(c=>c.label+(c.mult!==null?`（乘 ${c.mult}）`:'')).join('、')}`);
      if(removed.length)why.push(`解除：${removed.map(c=>c.label).join('、')}`);
      if(Number.isFinite(a.target)&&Number.isFinite(b.target)&&a.target!==b.target)why.push(`目标敞口 ${num(a.target)}× → ${num(b.target)}×`);
    }
    const bandText=`${num(band*100)} 个百分点`,direct=pre&&Math.abs(pre.gap)<=band+1e-12;
    if(!why.length)return `规则和目标与上次调仓后的目标（${ref.point.date}）相同，是价格波动引起的再平衡：${gapText||'资金权重偏离目标'}，超过再平衡带 ${bandText}，按原目标调回，敞口约 ${num(exA)}× → ${num(exB)}×。`;
    return `与上次调仓后的目标（${ref.point.date}，信号日 ${ref.point.signalDate}）相比：${why.join('；')}。${gapText?gapText+'，':'资金权重偏离'}${direct?'按规则不看再平衡带，收盘直接调仓':`超过再平衡带 ${bandText}，收盘调仓`}，敞口约 ${num(exA)}× → ${num(exB)}×。`;
  }
  // 多套平均的变动：先写平均值，再逐条写是什么让哪几套变了；最后是为什么在这一天成交。
  function ensembleChange(point,ref,{band,previous}){
    const S=root.StrategyCopy,c=S.causes(ref.point.ensemble,point.ensemble);
    if(!c?.list.length)return null;
    const pre=preTrade(point,previous),exA=exposure(pre?pre.weights:ref.point.weights).value,exB=exposure(point.weights).value,scale=point.ensemble.scale;
    const asset=c.asset?c.asset+'。':'';
    const direct=c.list.some(x=>x.again)||(pre&&Math.abs(pre.gap)<=band+1e-12);
    return `<p>和上次调仓的目标（信号日 ${esc(ref.point.signalDate)}）相比，16 套平均 <b>${num(c.before)}× → ${num(c.after)}×</b>，乘 ${num(scale)} 后目标 ${num(c.before*scale)}× → ${num(c.after*scale)}×。${esc(asset)}</p>`+
      `<ol class="px-causes${c.list.length===1?' single':''}">${c.list.map(x=>`<li>${esc(S.causeText(x))}。</li>`).join('')}</ol>`+
      `<p class="px-meta">${esc(c.rest)}${S.SETS}${pre?`调仓前 ${esc(pre.symbol)} 约 ${(pre.weights[pre.symbol]*100).toFixed(1)}%，目标 ${((point.weights?.[pre.symbol]??0)*100).toFixed(1)}%，`:''}${direct?`${c.list.some(x=>x.attack)?'有几套开始或不再按加速灯持有':'有新的抄底信号'}，不看再平衡带直接调仓`:`偏离超过再平衡带 ${num(band*100)} 个百分点，收盘调仓`}，敞口约 ${num(exA)}× → ${num(exB)}×。</p>`;
  }
  // 自定义策略（Exeter）：识别获胜规则、压力封顶及其他规则的当前状态。
  function custom(point,config){
    const reasons=ruleReasons(point),find=pre=>reasons.find(t=>t.startsWith(pre));
    const base=config?.baseExposure,used=[],skipped=[],context=[],nodes=[];
    let now=base;   // 逐层算出的目标敞口；读不出时为 NaN，页面就不写目标
    const momentum=find('选品方法'),asset=/动量选品结果 (\w+)/.exec(momentum||'')?.[1]||/常态 (\w+)/.exec(reasons.join(''))?.[1]||'QQQ';
    if(Number.isFinite(base))nodes.push({label:`常态 ${asset}`,value:num(base)+'×'});
    const head=reasons.find(t=>/^(GFSI|vix反转|蓝点|实心红点|空心红点|黄点|CCC|信用压力|利差高于|加速灯：|当前无已启用)/.test(t)&&!t.startsWith('黄点已于')&&!t.startsWith('黄点锁定中')&&!t.startsWith('CCC压力位蓝点限制'));
    if(head){
      const label=head.split(/[：:]/)[0],scale=/常态敞口 × 乘数 ([\d.]+)/.exec(head)?.[1];
      if(!head.startsWith('当前无已启用')){
        now=Number(/([\d.]+) 倍底层敞口|指定多头敞口 ([\d.]+)×|= ([\d.]+)× 底层敞口/.exec(head)?.slice(1).find(Boolean)
          ??(head.includes('清仓至 BIL')?0:scale?base*scale:/蓝点分批生效[^]*? = ([\d.]+) 倍/.exec(reasons.join(''))?.[1]));
        const known=Number.isFinite(now);
        used.push(card(known?`${label}：目标 ${num(now)}×`:label,tidy(head),'已采用'));
        nodes.push({label,value:known?num(now)+'×':'—'});
      }else used.push(card('没有预警生效',tidy(head),'常态'));
    }
    const gate=find('熊市闸门');
    if(gate){
      const m=/乘数 = [^=；]*= ([\d.]+)/.exec(gate)?.[1]??(/常态多头乘数为0/.test(gate)?'0':null);
      if(/本次常态多头(按乘数缩减|归零)/.test(gate)&&m!==null){
        now*=m;
        used.push(card(`熊市闸门：× ${num(m)}`,first(tidy(gate)),'当前生效'));
        nodes.push({label:'熊市闸门',value:Number.isFinite(now)?num(now)+'×':'× '+num(m)});
      }else context.push(`熊市闸门${m!==null?`乘数 ${num(m)}`:''}：${/抄底|GFSI(?! 顶)|vix/.test(head||'')?'抄底仓位不受闸门影响':gate.includes('处于零点释放窗口')?'盈利修正零点后暂停，不限制':'未作用于本次目标'}。`);
    }
    const dd=find('回撤闸');if(dd){now=NaN;used.push(card('回撤闸',first(tidy(dd)),'当前生效'));}
    const season=find('财报季灯');
    if(season){
      const short=/改为做空纳指 ([\d.]+)×/.exec(season)?.[1],hurt=season.includes('（市场受伤）');
      if(short){
        now=-Number(short);
        used.push(card(`${hurt?'受伤做空：':'财报季灯灭：做空 '}${num(short)}×`,tidy(season),'已采用'));
        nodes.push({label:hurt?'受伤做空':'财报季灯',value:num(now)+'×'});
      }else context.push(tidy(season));
    }
    const cap=find('CCC压力位蓝点限制');
    if(cap){
      const on=/成立；/.test(cap)&&/已限制最终多头/.test(cap);
      const after=/最终目标 ([\d.]+)×/.exec(cap)?.[1],before=/本层前目标 ([\d.]+)×/.exec(cap)?.[1];
      const vol=/10日年化实现波动率 ([\d.]+)%/.exec(cap)?.[1],limit=/多头上限 (min\([^)]*\) = [\d.]+×)/.exec(cap)?.[1];
      const release=/解除封顶另需[^。]*。/.exec(cap)?.[0]||'';
      if(on&&after){
        used.push(card(`CCC 极端压力封顶：${num(after)}×`,tidy(`CCC 252日分位 ≥ 95，多头目标受波动率上限约束${limit?`：${limit}`:''}${vol?`（QQQ 10日波动率 ${vol}%）`:''}。目标从 ${before}× 降到 ${after}×。${release}`),'当前生效'));
        now=Number(after);
        nodes.push({label:'压力封顶',value:num(after)+'×'});
      }else context.push('CCC 极端压力未成立，波动率上限不生效。');
    }
    const both=find('同时生效');
    if(both&&head){
      const winner=head.split(/[：:]/)[0];
      const others=[...both.matchAll(/([^、：]+?)（(\d+)）/g)].map(m=>({label:m[1].replace(/^同时生效：/,''),priority:m[2]})).filter(r=>r.label!==winner);
      if(others.length)skipped.push(card(others.map(r=>r.label).join('、'),`${others.map(r=>`${r.label}（优先级 ${r.priority}）`).join('、')}同时成立，但同日只采用优先级最高的 ${winner}，不叠加。`,'未采用','muted'));
    }
    const yellow=reasons.find(t=>t.startsWith('黄点已于')||t.startsWith('黄点锁定中'));if(yellow)context.push(tidy(first(yellow)));
    const bb=find('BB ');
    if(bb){const m=/BB ([\d.]+)% · BB200 ([\d.]+)% · BB10 ([\d.]+)%。确认 (是|否)，回落 (是|否)/.exec(bb);
      context.push(m?`BB 利差 ${m[1]}%（200日线 ${num(m[2])}%，10日线 ${num(m[3])}%）：${m[4]==='是'?'已确认':'未确认'} CCC 高于线信号，${m[5]==='是'?'已回落':'未回落'}。`:tidy(bb));}
    if(momentum)context.push(tidy(momentum.replace(/^选品方法 [^。]*。\s*/,'动量选品：')));
    const rebalanceNote=reasons.find(t=>t.startsWith('目标不变，实际资金权重偏离'));if(rebalanceNote)context.push(tidy(rebalanceNote));
    return {nodes,used:used.join(''),skipped:skipped.join(''),context,target:now};
  }
  // 多套平均（Exeter-River）：平均值 → 仓位系数，再列每种结果有几套。
  function averaged(point){
    const {ensemble}=point,reasons=point.reasons||[],find=pre=>reasons.find(t=>t.startsWith(pre)),x=ensemble.scale*ensemble.mean;
    const used=root.StrategyCopy.groupRows(ensemble).map(r=>card(`${r.count} 套：目标 ${r.exposure}`,`${r.state}。`,`${r.count}/${ensemble.count}`)).join('');
    const context=[find('选品方法')?.replace(/^选品方法 [^。]*。\s*/,'动量选品：'),find('熊市闸门'),find('盈利修正'),find('财报季灯'),find('BB 利差'),find('目标不变，实际资金权重偏离')].filter(Boolean).map(tidy);
    return {nodes:[{label:`${ensemble.count} 套平均`,value:num(ensemble.mean)+'×'},{label:`乘仓位系数 ${num(ensemble.scale)}`,value:num(x)+'×'}],used,skipped:'',context,
      reason:`${ensemble.count} 套平均 ${num(ensemble.mean)}×，乘 ${num(ensemble.scale)} 后 ${num(x)}×`,target:x};
  }
  // 原六套策略：首句是结论，其余为「规则名：说明」。
  function original(point){
    const [summary,...rest]=point.reasons||[];
    const used=rest.map(t=>{const i=t.indexOf('：');return i>0?card(t.slice(0,i),tidy(t.slice(i+1)),/常态选品|基准/.test(t.slice(0,i))?'基准':'当前生效'):card(tidy(t),'');}).join('');
    return {summary,used,skipped:'',context:[],nodes:[]};
  }
  function render(point,previous,options={}){
    const {config,isCustom,lastTrade,band=0.05}=options;
    const x=exposure(point.weights);
    const parts=point.ensemble?averaged(point):isCustom?custom(point,config):original(point);
    if(point.provisional){
      parts.used=card(point.provisional.halved?'断更减半：× 0.5':'数据断更',point.reasons[0],point.provisional.halved?'当前生效':'沿用')+parts.used;
      if(point.provisional.halved){
        const full=parts.nodes.length?Number(String(parts.nodes.at(-1).value).replace('×','')):NaN;
        if(Number.isFinite(full)){parts.nodes.push({label:'断更减半',value:num(full/2)+'×'});if(parts.target)parts.target/=2;if(parts.reason)parts.reason+=`，断更减半后 ${num(full/2)}×`;}
      }
    }
    const reason=parts.reason??(isCustom?(parts.nodes.length>1?parts.nodes.slice(1).map(n=>`${n.label} ${n.value}`).join(' → '):'没有预警生效，按常态持有'):tidy(parts.summary||point.state).replace(/。+$/,''));
    const pre=preTrade(point,previous);
    const traded=point.rebalanced&&previous?`收盘调仓：${weightText(pre?pre.weights:previous.weights)}${pre?'（调仓前，估算）':''} → ${weightText(point.weights)}`:point.rebalanced?'收盘调仓':'当日未调仓，按已有持仓估值';
    const target=parts.target??Number(/最终敞口 ([\d.]+) 倍/.exec(parts.summary||'')?.[1]);
    // 目标（信号决定）与实际持仓（上次调仓后随价格漂移）分开写，避免两个敞口看似矛盾。
    const eq=Object.entries(point.weights||{}).filter(([k,w])=>k!=='BIL'&&w>1e-9);
    const lev=eq.length===1?LEVERAGE[eq[0][0].replace(/^SYN_/,'')]:null;
    const drifting=Number.isFinite(target)&&Math.abs(target-x.value)>0.02&&!point.rebalanced;
    const tw=drifting&&lev?target/lev:null,hw=drifting&&lev?eq[0][1]:null;
    const lastTradePoint=options.lastTradePoint;
    const drift=drifting?(lev?`目标 ${eq[0][0]} ${(tw*100).toFixed(1)}%（${num(target)}×），实际 ${(hw*100).toFixed(1)}%（${num(x.value)}×），相差 ${Math.abs((tw-hw)*100).toFixed(1)} 个百分点，未超过 ${num(band*100)} 个百分点的再平衡带，所以没有调仓。`
      :`目标 ${num(target)}×，实际 ${num(x.value)}×，资金权重偏离未超过 ${num(band*100)} 个百分点的再平衡带，所以没有调仓。`)
      +(lastTradePoint?`实际持仓来自 ${lastTradePoint.date} 的调仓（${weightText(lastTradePoint.weights)}），之后随价格漂移。`:''):'';
    let html=`<div class="px-summary"><p>${drifting?'目标':'持有'} ${drifting?`<b>${num(target)}× ${x.underlying}</b>底层敞口，实际持有 <b>${esc(weightText(point.weights))}</b>（约 ${num(x.value)}×）。`:`<b>${esc(weightText(point.weights))}</b>，约 <b>${num(x.value)}× ${x.underlying}</b>底层敞口。`}</p>${drift?`<p class="px-meta">${esc(drift)}</p>`:''}<p>仓位来由：${esc(reason)}。</p><p class="px-meta">${point.replayed?'历史回放 · ':''}信号日 ${esc(point.signalDate||'待首个完整收盘')} · ${esc(traded)}</p></div>`;
    const moved=move(point,previous),movedTitle=`${moved?`${moveIcon(moved.kind)}${esc(moved.label)} · `:''}仓位变动原因`;
    if(point.rebalanced&&lastTrade)html+=`<div class="px-change"><b>${movedTitle}</b>${(point.ensemble&&ensembleChange(point,lastTrade,{band,previous})?.replace(/^/,outageChange(point,lastTrade.point)?`<p>${esc(outageChange(point,lastTrade.point))}。</p>`:''))||`<p>${esc(changeReason(point,lastTrade,{isCustom,band,previous}))}</p>`}</div>`;
    else if(point.rebalanced)html+=`<div class="px-change"><b>${movedTitle}</b><p>样本外区间的首次调仓：按信号日 ${esc(point.signalDate)} 的目标建立仓位。</p></div>`;
    if(parts.nodes.length>1)html+=chain(drifting?[...parts.nodes.slice(0,-1),{...parts.nodes.at(-1),label:'目标 · '+parts.nodes.at(-1).label},{label:'实际持仓',value:num(x.value)+'×',held:true}]:parts.nodes);
    html+=group(point.ensemble?'16 套各自的结果':'决定仓位的规则',parts.used)+group('同时生效但未采用',parts.skipped);
    if(parts.context.length)html+=group(point.ensemble?'对各套都一样的部分':'背景状态（不改变本次仓位）',card(point.ensemble?'选品、闸门与 BB 读数':'其他规则的当前状态',parts.context.join(' '),'','muted'));
    if((point.reasons||[]).length)html+=`<details class="px-raw"><summary>查看原始依据（${point.reasons.length} 条）</summary>${point.reasons.map(t=>`<p>${esc(t)}</p>`).join('')}</details>`;
    return html;
  }
  function shortReason(point,ref,opts){
    const brief=point.ensemble&&root.StrategyCopy.change(ref.point.ensemble,point.ensemble,3),outage=outageChange(point,ref.point);
    if(brief)return [outage,brief].filter(Boolean).join('；');
    const full=changeReason(point,ref,opts),pre=preTrade(point,opts.previous),band=num(opts.band*100);
    if(full.startsWith('规则和目标与上次调仓后的目标'))return pre?`价格波动再平衡：当日 ${pre.symbol} 约 ${pre.ret>=0?'+':''}${(pre.ret*100).toFixed(1)}%，权重漂移到约 ${(pre.weights[pre.symbol]*100).toFixed(1)}%，偏离目标 ${Math.abs(pre.gap*100).toFixed(1)} 个百分点（再平衡带 ${band}）`:`价格波动再平衡（偏离超过 ${band} 个百分点）`;
    return full.replace(/^与上次调仓后的目标（[^）]*）相比：/,'').replace(/。(调仓前|资金权重偏离)[^]*$/,'');
  }
  const comparable=(point,isCustom)=>isCustom?!!point.state:describe(point,false).target!==null;
  root.PositionExplain=Object.freeze({render,exposure,weightText,changeReason,shortReason,comparable,preTrade,MOVES,move,moveShape,moveIcon});
})(typeof window!=='undefined'?window:globalThis);
