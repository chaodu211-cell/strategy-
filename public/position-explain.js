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
  const chain=nodes=>`<div class="px-chain">${nodes.map((n,i)=>`${i?'<span class="px-arrow">→</span>':''}<span class="px-node${i===nodes.length-1&&nodes.length>1?' final':''}"><small>${esc(n.label)}</small><b>${esc(n.value)}</b></span>`).join('')}</div>`;

  // 自定义策略（Exeter）：识别获胜规则、压力封顶及其他规则的当前状态。
  function custom(point,config){
    const reasons=point.reasons||[],find=pre=>reasons.find(t=>t.startsWith(pre));
    const base=config?.baseExposure,used=[],skipped=[],context=[],nodes=[];
    const momentum=find('选品方法'),asset=/动量选品结果 (\w+)/.exec(momentum||'')?.[1]||/常态 (\w+)/.exec(reasons.join(''))?.[1]||'QQQ';
    if(Number.isFinite(base))nodes.push({label:`常态 ${asset}`,value:num(base)+'×'});
    const head=reasons.find(t=>/^(GFSI|vix反转|蓝点|实心红点|空心红点|黄点|CCC|信用压力|利差高于|当前无已启用)/.test(t)&&!t.startsWith('黄点已于')&&!t.startsWith('黄点锁定中')&&!t.startsWith('CCC压力位蓝点限制'));
    if(head){
      const label=head.split(/[：:]/)[0],target=/([\d.]+) 倍底层敞口/.exec(head)?.[1];
      if(!head.startsWith('当前无已启用')){
        used.push(card(target?`${label}：目标 ${num(target)}×`:label,tidy(head),'已采用'));
        nodes.push({label,value:target?num(target)+'×':'—'});
      }else used.push(card('没有预警生效',tidy(head),'常态'));
    }
    const gate=find('熊市闸门');
    if(gate){
      const m=/乘数 = [^=；]*= ([\d.]+)/.exec(gate)?.[1]??(/常态多头乘数为0/.test(gate)?'0':null);
      const applied=!/本次采用独立配置或原目标已非多头|未生效/.test(gate);
      if(applied&&m!==null){used.push(card(`熊市闸门：× ${num(m)}`,first(tidy(gate)),'当前生效'));nodes.push({label:'熊市闸门',value:'× '+num(m)});}
      else context.push(`熊市闸门${m!==null?`乘数 ${num(m)}`:''}：${/抄底|GFSI|vix/.test(head||'')?'抄底仓位不受闸门影响':'未作用于本次目标'}。`);
    }
    const dd=find('回撤闸');if(dd)used.push(card('回撤闸',first(tidy(dd)),'当前生效'));
    const cap=find('CCC压力位蓝点限制');
    if(cap){
      const on=/成立；/.test(cap)&&/已限制最终多头/.test(cap);
      const after=/最终目标 ([\d.]+)×/.exec(cap)?.[1],before=/本层前目标 ([\d.]+)×/.exec(cap)?.[1];
      const vol=/10日年化实现波动率 ([\d.]+)%/.exec(cap)?.[1],limit=/多头上限 (min\([^)]*\) = [\d.]+×)/.exec(cap)?.[1];
      const release=/解除封顶另需[^。]*。/.exec(cap)?.[0]||'';
      if(on&&after){
        used.push(card(`CCC 极端压力封顶：${num(after)}×`,tidy(`CCC 252日分位 ≥ 95，多头目标受波动率上限约束${limit?`：${limit}`:''}${vol?`（QQQ 10日波动率 ${vol}%）`:''}。目标从 ${before}× 降到 ${after}×。${release}`),'当前生效'));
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
    return {nodes,used:used.join(''),skipped:skipped.join(''),context};
  }
  // 原六套策略：首句是结论，其余为「规则名：说明」。
  function original(point){
    const [summary,...rest]=point.reasons||[];
    const used=rest.map(t=>{const i=t.indexOf('：');return i>0?card(t.slice(0,i),tidy(t.slice(i+1)),/常态选品|基准/.test(t.slice(0,i))?'基准':'当前生效'):card(tidy(t),'');}).join('');
    return {summary,used,skipped:'',context:[],nodes:[]};
  }
  function render(point,previous,options={}){
    const {config,isCustom}=options;
    const x=exposure(point.weights);
    const parts=isCustom?custom(point,config):original(point);
    const reason=isCustom?(parts.nodes.length>1?parts.nodes.slice(1).map(n=>`${n.label} ${n.value}`).join(' → '):'没有预警生效，按常态持有'):tidy(parts.summary||point.state).replace(/。+$/,'');
    const traded=point.rebalanced&&previous?`收盘调仓：${weightText(previous.weights)} → ${weightText(point.weights)}`:point.rebalanced?'收盘调仓':'当日未调仓，按已有持仓估值';
    const target=isCustom?(parts.nodes.length?Number(String(parts.nodes.at(-1).value).replace('×','')):null):Number(/最终敞口 ([\d.]+) 倍/.exec(parts.summary||'')?.[1]);
    const drift=Number.isFinite(target)&&Math.abs(target-x.value)>0.02&&!point.rebalanced?`目标 ${num(target)}×；收盘后价格变动使实际敞口偏离到约 ${num(x.value)}×，资金权重偏离未超过再平衡带，未调仓。`:'';
    let html=`<div class="px-summary"><p>持有 <b>${esc(weightText(point.weights))}</b>，约 <b>${num(x.value)}× ${x.underlying}</b>底层敞口。</p>${drift?`<p class="px-meta">${esc(drift)}</p>`:''}<p>仓位来由：${esc(reason)}。</p><p class="px-meta">${point.replayed?'历史回放 · ':''}信号日 ${esc(point.signalDate||'待首个完整收盘')} · ${esc(traded)}</p></div>`;
    if(parts.nodes.length>1)html+=chain(parts.nodes);
    html+=group('决定仓位的规则',parts.used)+group('同时生效但未采用',parts.skipped);
    if(parts.context.length)html+=group('背景状态（不改变本次仓位）',card('其他规则的当前状态',parts.context.join(' '),'','muted'));
    if((point.reasons||[]).length)html+=`<details class="px-raw"><summary>查看原始依据（${point.reasons.length} 条）</summary>${point.reasons.map(t=>`<p>${esc(t)}</p>`).join('')}</details>`;
    return html;
  }
  root.PositionExplain=Object.freeze({render,exposure,weightText});
})(typeof window!=='undefined'?window:globalThis);
