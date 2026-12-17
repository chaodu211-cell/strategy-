'use strict';
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
let DATA,researchVersion=null,researchExtension=null;
let RUNTIME = {mode:'sites'};
let MONITOR = null;
let initialized = false;
let refreshing = false;
let lastSuccessMonitor = null;
let HISTORY_DETAILS = null;
let historyLoadState = 'idle';
let DAILY_HISTORY=null,dailyHistoryState='idle',chartRange=null,chartRangeDates=[],rangeFrame=null;
let customResult = null, customReadings = null, historySource = 'original';
let customExtension=null,latestVix=null,registeredStrategy=null,UPSTREAM=null;
let customChartWindow = 'inSample';
const annotationFilters = new Set(ModelAnnotations.TYPES.map(t=>t.id));
const strategyDetails = StrategyDetails.attach(s=>{
  if(s.configSnapshot){
    $('#custom-form').dispatchEvent(new CustomEvent('registered-backtest',{detail:s.configSnapshot}));
  }else{
    historySource='original';renderHistory();
    $('#history').scrollIntoView({behavior:'smooth',block:'start'});
  }
});
let selection = { family: 'simple', risk: 'balanced', window: 'inSample' };
let allocationFamily = 'simple';
const riskNames = {conservative:'稳健',balanced:'均衡',aggressive:'进取'};
const riskDescriptions = {conservative:'控制敞口，优先防守',balanced:'参与增长，兼顾风险',aggressive:'放大参与，承受波动'};
const fmt = (n, digits = 1) => Number(n).toFixed(digits);
const pct = (n, digits = 1) => `${fmt(n * 100, digits)}%`;
const weight = (n) => pct(n, Math.abs(n * 100 - Math.round(n * 100)) < .001 ? 0 : 2);
const escapeHTML = (str) => String(str).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const displayName = (s) => s.family === 'fitted' ? `拟合·${riskNames[s.risk]}` : s.name;
const selected = () => DATA.strategies.find(s => s.family === selection.family && s.risk === selection.risk);
const selectedAllocation = () => allocationFamily==='custom'?registeredAllocation():selected();
const holdingText = (s) => s.holdings.length ? s.holdings.map(h => `${h.symbol} ${weight(h.weight)}`).join(' / ') : '无权益持仓';
document.addEventListener('registered-strategy',event=>{
  registeredStrategy=event.detail;
  if(DATA){renderAllocation();renderUpstream();}
});

let LEDGER={};
document.addEventListener('forward-ledger',e=>{LEDGER=e.detail||{};if(typeof DATA!=='undefined'&&DATA&&selectedAllocation())renderAllocation();});
function heldCompare(current){
  const host=$('#held-compare');if(!host)return;
  const entry=LEDGER[current.id];
  const lev={QQQ:1,SOXX:1,QLD:2,USD:2,TQQQ:3,SOXL:3,PSQ:-1,SQQQ:-3};
  const target={};current.holdings.forEach(h=>target[h.symbol]=(target[h.symbol]||0)+h.weight);
  const tgtText=Object.keys(target).length?Object.entries(target).map(([k,v])=>`${k} ${weight(v)}`).join(' + ')+` · BIL ${weight(Math.max(0,1-Object.values(target).reduce((a,b)=>a+b,0)))}`:'BIL 100%';
  const row=(label,text,exp,meta,cls='')=>`<div class="held-row ${cls}"><span>${label}</span><strong>${escapeHTML(text)}</strong><b>${exp}</b><small>${escapeHTML(meta)}</small></div>`;
  let html=row('理论持仓',tgtText,`${fmt(current.exposure,2)}×`,(()=>{const sd=current.signalDate||DATA.meta.signalDate,d=new Date(sd+'T12:00:00Z');do d.setUTCDate(d.getUTCDate()+1);while([0,6].includes(d.getUTCDay()));return `信号日 ${sd}，${d.getUTCMonth()+1}月${d.getUTCDate()}日收盘的理论持仓`;})());
  if(!entry){host.innerHTML=html+`<p class="held-note">样本外账本暂无该策略的实际持仓记录。</p>`;return;}
  const w=entry.point.weights||{},eq=Object.entries(w).filter(([k])=>k!=='BIL');
  const ex=eq.reduce((a,[k,v])=>a+v*(lev[k.replace(/^SYN_/,'')]??1),0);
  const heldText=eq.length?eq.map(([k,v])=>`${k} ${weight(v)}`).join(' + ')+` · BIL ${weight(w.BIL??0)}`:'BIL 100%';
  html+=row('实际持仓',heldText,`${fmt(ex,2)}×`,`${entry.point.date} 收盘（含价格漂移）`,'held');
  const keys=new Set([...Object.keys(target),...eq.map(([k])=>k)]);
  const switched=[...keys].some(k=>!(k in target)||!(k in w));
  const gap=Math.max(0,...[...keys].map(k=>Math.abs((target[k]||0)-(w[k]||0))));
  const pp=x=>fmt(x*100,1);
  const note=switched?'标的与目标不同，下一收盘将调仓到理论持仓。'
    :gap<0.0005?'实际持仓与理论持仓一致。'
    :gap>entry.band?`最大偏离 ${pp(gap)} 个百分点，超过 ${pp(entry.band)} 个百分点再平衡带，下一收盘调仓到理论持仓。`
    :`最大偏离 ${pp(gap)} 个百分点，未超过 ${pp(entry.band)} 个百分点再平衡带，维持实际持仓，不调仓。`;
  host.innerHTML=html+`<p class="held-note">${note}</p>`;
}
function registeredAllocation(){
  const pending=registeredStrategy?.pending;
  if(!pending)return null;
  const {id,name,configSnapshot}=registeredStrategy;
  const {BIL:cash=0,...equity}=pending.weights;
  const leverage={QQQ:1,SOXX:1,QLD:2,USD:2,TQQQ:3,SOXL:3,PSQ:-1,SQQQ:-3};
  const holdings=Object.entries(equity).map(([symbol,weight])=>{
    const ticker=symbol.replace(/^SYN_/,'');
    return {symbol,weight,leverage:leverage[ticker],underlying:['SOXX','USD','SOXL'].includes(ticker)?'SOXX':'QQQ'};
  });
  const exposure=holdings.reduce((sum,h)=>sum+h.weight*h.leverage,0);
  const terms=holdings.map(h=>`${h.symbol} ${weight(h.weight)} × ${h.leverage}`).join(' + ');
  return {id,name,configSnapshot,holdings,cash,exposure,baseExposure:configSnapshot.baseExposure,
    selection:pending.selection,signalDate:pending.signalDate,state:pending.state,
    summary:pending.state,allocationBreakdown:pending.allocationBreakdown,
    formula:terms?`${terms} ≈ ${fmt(exposure,2)} 倍底层敞口`:'权益工具 0% → 底层敞口 0倍',
    reasons:(pending.reasons??[]).map(detail=>({title:'',detail,active:true}))};
}

function init() {
  const {meta,models} = DATA;
  $$('[data-signal-date]').forEach(el => el.textContent = meta.signalDate.replaceAll('-','.'));
  $('.signal-panel:first-child .signal-title .tag').textContent=models.fit.state==='未触发离场约束'?'择时许可':'离场约束';
  $('.signal-panel:last-child .signal-title .tag').textContent=models.credit.phase==='压力'?'信用压力':models.credit.phase;
  $('#fit-state-title').textContent = models.fit.state;
  $('#fit-state-detail').textContent = models.fit.facts.slice(0,2).join(' ');
  $('#credit-state-title').textContent = `${models.credit.above200?'高于':'不高于'}200日均线 · ${models.credit.phase}阶段`;
  $('#credit-state-detail').textContent = models.credit.facts.at(-1);
  $('#fit-temperature').textContent = fmt(models.fit.temperature);
  $('#fit-tdc').textContent = fmt(models.fit.tdc);
  $('#fit-blue-temperature').textContent = Number.isFinite(models.fit.blueTemperature)?fmt(models.fit.blueTemperature):'—';
  $('#fit-red-threshold').textContent = Number.isFinite(models.fit.redThreshold)?`门槛 ${fmt(models.fit.redThreshold,1)}`:'';
  $('#fit-blue-threshold').textContent = Number.isFinite(models.fit.blueThreshold)?`门槛 < ${models.fit.blueThreshold} · VIX ${Number.isFinite(models.fit.vix)?fmt(models.fit.vix,1):'—'} / ${models.fit.vixThreshold??30}`:'';
  $('#credit-spread').innerHTML = `${fmt(models.credit.spread,2)}<small>%</small>`;
  $('#credit-ma').innerHTML = `${fmt(models.credit.ma200,2)}<small>%</small>`;
  $('#credit-percentile').textContent = `${fmt(models.credit.percentile)} / 100`;
  $('#credit-percentile-fill').style.width = `${models.credit.percentile}%`;
  $('#credit-footnote').textContent = `源模型实际观察日 ${models.credit.observationDate || meta.cccObservationDate}；组合使用值 ${meta.cccObservationDate}，已按原规则滞后。历史分位不是风险概率。`;
  const eventItem=e=>`<div class="event-item"><i class="event-dot ${escapeHTML(e.type)}"></i><div class="event-info"><div><span>${escapeHTML(e.label)}</span><small>${e.age===null?'尚无记录':e.age+' 交易日前'}</small></div><p>${e.date || '—'}</p></div></div>`;
  $('#fit-events').innerHTML = models.fit.events.map(eventItem).join('');
  $('#credit-events').innerHTML = (models.credit.events||[]).map(eventItem).join('');
  renderFitWarnings(models.fit);
  renderBb(models.credit.bb);
  renderUpstream();
  $('#footer-date').textContent = `历史研究 · ${meta.backtestEnd || '2026-10-22'}`;
  render();
  renderMonitor();
  if (initialized) return;
  initialized = true;
  $('#refresh-live').addEventListener('click',()=>refreshLive());
  $$('[data-family]').forEach(button=>button.addEventListener('click',()=>{
    allocationFamily=button.dataset.family;
    if(allocationFamily==='custom'){renderAllocation();return;}
    selection.family=allocationFamily;historySource='original';render();
  }));
  $$('[data-window]').forEach(button=>button.addEventListener('click',()=>{selection.window=button.dataset.window;chartRange=null;renderHistory();}));
  $$('[data-custom-chart-window]').forEach(button => button.addEventListener('click', () => {
    customChartWindow = button.dataset.customChartWindow;
    chartRange = null;
    renderHistory();
  }));
  $('#download-snapshot').addEventListener('click', downloadSnapshot);
  $('#annotation-controls').addEventListener('change',event=>{const id=event.target.dataset.annotationFilter;if(!id)return;if(event.target.checked)annotationFilters.add(id);else annotationFilters.delete(id);renderHistory();});
  attachHistoryRangeControls();
  CustomControls.attach((result,readings,registered)=>{chartRange=null;if(registered)customChartWindow='full';customResult=result;customReadings=readings;historySource='custom';$$('[data-history-source="custom"]').forEach(b=>b.disabled=false);renderHistory();},()=>({extension:customExtension,vix:latestVix}));
  $$('[data-history-source]').forEach(button=>button.addEventListener('click',()=>{historySource=button.dataset.historySource;renderHistory();}));
  $('#open-strategy-details').addEventListener('click',()=>strategyDetails.open(selectedAllocation(),'#open-strategy-details'));
  render();
  const observer = new IntersectionObserver(entries=>{
    const active = entries.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];
    if(active) $$('.nav-link').forEach(a=>a.classList.toggle('active',a.getAttribute('href') === `#${active.target.id}`));
  },{rootMargin:'-100px 0px -50% 0px',threshold:0});
  $$('.anchor-section').forEach(section=>observer.observe(section));
}

const LEVEL_TEXT={active:'生效中',watch:'接近触发',clear:'未触发'};
function renderFitWarnings(fit){
  const list=fit.warnings||[];
  const host=$('#fit-warnings');
  if(!list.length){host.innerHTML='<p class="warning-empty">源模型尚未提供预警明细。</p>';$('#fit-warning-count').textContent='';return;}
  const order={active:0,watch:1,clear:2},sorted=[...list].sort((a,b)=>order[a.level]-order[b.level]);
  const active=list.filter(w=>w.level==='active').length,watch=list.filter(w=>w.level==='watch').length;
  $('#fit-warning-count').textContent=[active?`${active} 项生效`:'',watch?`${watch} 项接近触发`:'',!active&&!watch?'当前无预警':''].filter(Boolean).join(' · ')+(fit.regime?` · 温度区间：${fit.regime}`:'');
  host.innerHTML=sorted.map(w=>`<details class="warning-item ${w.level}"><summary><i></i><b>${escapeHTML(w.label)}</b><span class="warning-level">${LEVEL_TEXT[w.level]||''}</span><span class="warning-status">${escapeHTML(w.status)}</span></summary><p>${escapeHTML(w.detail||'')}</p></details>`).join('');
}
function renderBb(bb){
  const host=$('#credit-bb');host.hidden=!bb;if(!bb)return;
  const p=n=>Number.isFinite(n)?`${fmt(n,2)}%`:'—';
  $('#bb-date').textContent=`观察日 ${bb.date}`;
  $('#bb-spread').textContent=p(bb.spread);$('#bb-ma200').textContent=p(bb.ma200);$('#bb-ma10').textContent=p(bb.ma10);
  $('#bb-confirm').textContent=bb.confirmation||`BB ${bb.above200?'高于':'低于'} 200 日均线。`;
  $('#bb-cap').textContent=bb.stressCap||(bb.falling?'BB 低于 10 日线且 10 日线下行（回落）。':'BB 未回落。');
}
function registeredRule(id){return registeredStrategy?.configSnapshot?.rules?.find(r=>r.id===id)??null;}
function auxCard(id,{tag,level,value,sub,facts,usage}){
  const card=document.getElementById(id);if(!card)return;
  const t=card.querySelector('[data-aux-tag]');t.textContent=tag;t.className='tag '+(level==='active'?'green':level==='watch'?'amber':'');
  card.classList.toggle('is-active',level==='active');
  card.querySelector('[data-aux-value]').textContent=value;
  card.querySelector('[data-aux-sub]').textContent=sub||'';
  card.querySelector('[data-aux-facts]').innerHTML=(facts||[]).filter(Boolean).map(f=>`<li>${escapeHTML(f)}</li>`).join('');
  const u=card.querySelector('[data-aux-usage]');u.textContent=usage||'';u.hidden=!usage;
}
function renderUpstream(){
  const up=UPSTREAM||{},name=registeredStrategy?.name||'登记策略',cfg=registeredStrategy?.configSnapshot;
  const ruleUse=(id,label)=>{const r=registeredRule(id);if(!r||r.action==='ignore')return `${name}：未使用此信号。`;
    return `${name}：${label}后 ${r.days} 个交易日内，抄底至 ${r.value}× 底层敞口（优先级 ${r.priority}）。`;};
  const g=up.gfsi;
  if(g)auxCard('model-gfsi',{tag:g.bottomActive?'抄底窗口':'无底部信号',level:g.bottomActive?'active':g.pct3y>=80?'watch':'clear',
    value:`${g.pct3y}`,sub:`GFSI ${g.gfsi} · 20 日前分位 ${g.pct3yPrev20??'—'} · 读数 ${g.date}`,
    facts:[g.lastBottom?`最近底部信号 ${g.lastBottom}（${g.bottomAge} 个交易日前${g.bottomActive?`，仍在 ${g.windowDays} 日窗口内`:''}）`:'尚无底部信号',
      g.lastTop?`最近顶部预警 ${g.lastTop.date} · ${g.lastTop.verdict}`:'',
      ...(g.recent||[]).filter(r=>r.date>(g.lastBottom||'')&&r.kind!=='顶部预警').map(r=>`${r.date} ${r.kind}（${r.verdict}，不参与持仓）`)],
    usage:ruleUse('gfsi','底部信号')});
  const v=up.vix;
  if(v)auxCard('model-vix',{tag:v.active?'持仓窗口':'未触发',level:v.active?'active':'clear',
    value:v.lastEvent||'—',sub:v.age!==null?`${v.age} 个交易日前 · 数据至 ${v.through}`:'',
    facts:[v.blueDate?`对应实心蓝点 ${v.blueDate}，等待 ${v.wait} 日后期限结构恢复`:'',`历史共 ${v.count} 次；此前 ${(v.recent||[]).slice(1).map(r=>r.date).join('、')||'—'}`],
    usage:ruleUse('triangle','触发')});
  const r=up.revision;
  if(r){const sign=n=>Number.isFinite(n)?(n>0?'+':'')+fmt(n,2):'—';
    auxCard('model-revision',{tag:r.active?'闸门暂停中':r.watch?'下修加速':'未触发',level:r.active?'active':r.watch?'watch':'clear',
    value:Number.isFinite(r.x13)?`${sign(r.x13)}%`:'—',sub:`修正加速度 ${sign(r.a8)} · 周报 ${r.date}`,
    facts:[r.lastEvent?`最近零点 ${r.lastEvent}${r.active?`，熊市闸门暂停 ${r.windowDays} 个交易日内`:''}`:'尚无零点',
      '零点：13 周纯修正为负时，修正加速度由负转正（下修速度见顶）。'],
    usage:cfg?.revisionZeroGateReleaseEnabled&&cfg?.bearGateEnabled?`${name}：零点后暂停熊市闸门 ${r.windowDays} 个交易日。`:`${name}：未使用此信号。`});}
  $('#aux-models').hidden=!(g||v||r);
}

function render() {
  renderAllocation();
  renderHistory();
}

function renderAllocation() {
  $$('[data-family]').forEach(button=>{const active=button.dataset.family===allocationFamily;button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});
  const current=selectedAllocation(),custom=allocationFamily==='custom';
  const options=$('#risk-options');
  options.dataset.strategyFamily=allocationFamily;
  const choices=custom?(current?[current]:[]):DATA.strategies.filter(s=>s.family===selection.family);
  options.innerHTML=choices.map(s=>{
    const active=s.id===current.id,title=custom?s.name:riskNames[s.risk],description=custom?'':riskDescriptions[s.risk];
    return `<button class="risk-option ${active?'active':''}" data-allocation-strategy="${s.id}" aria-haspopup="dialog" aria-controls="strategy-dialog" aria-pressed="${active}"><div><strong>${escapeHTML(title)} <small style="display:inline;margin-left:4px;font-weight:400">${s.baseExposure}× 常态</small></strong>${description?`<small>${description}</small>`:''}</div><span>当前 ${fmt(s.exposure,2)}×</span><span class="risk-more">查看策略 ↗</span></button>`;
  }).join('');
  if(!current)options.innerHTML=`<p class="forward-meta" role="status">${registeredStrategy?escapeHTML(registeredStrategy.name)+' · ':''}等待已核验的目标仓位</p>`;
  $$('[data-allocation-strategy]').forEach(button=>button.addEventListener('click',()=>{
    const s=choices.find(s=>s.id===button.dataset.allocationStrategy);
    if(!custom){selection.risk=s.risk;historySource='original';render();}
    strategyDetails.open(s,`[data-allocation-strategy="${s.id}"]`);
  }));
  $('#open-strategy-details').disabled=!current;
  $('#allocation-grid').hidden=!current;
  if(current)renderAllocationDetails(current);
  renderHoldings(current);
}

function renderAllocationDetails(current) {
  $('#allocation-title').textContent = displayName(current);
  $('#allocation-date').textContent = `信号日 ${current.signalDate || DATA.meta.signalDate} · ${current.liveStatus==='blocked'?'保留最后完整结果':'次日收盘成交'}`;
  const capped=current.allocationBreakdown?.steps?.some(x=>x.kind==='volatilityCap'),bottom=current.allocationBreakdown?.steps?.[0]?.kind==='target'&&current.allocationBreakdown.steps[0].value>current.baseExposure;
  if(current.configSnapshot&&(capped||bottom)){$('#position-status').textContent=(bottom?'抄底':'常态')+(capped?' · 压力封顶':'');$('#position-status').className='tag '+(capped?'amber':'green');}
  else $('#position-status').textContent = current.exposure === 0 ? '风控 · 防守' : current.exposure < 0 ? '风控 · 反向' : current.exposure < current.baseExposure ? '风控 · 减仓' : '常态持有';
  if(!(current.configSnapshot&&(capped||bottom)))$('#position-status').className = 'tag '+(current.exposure===0?'amber':'green');
  $('#exposure-value').textContent = `${fmt(current.exposure,2)}×`;
  $('#underlying-label').textContent = current.exposure===0?'BIL 现金类持仓':(current.selection==='SOXX'?'半导体底层敞口':'纳指底层敞口');
  const equity = Math.min(1,current.holdings.reduce((sum,h)=>sum+h.weight,0));
  $('#allocation-donut').style.background = `conic-gradient(var(--green) ${equity*100}%, var(--cash) ${equity*100}% 100%)`;
  $('#allocation-legend').innerHTML = current.holdings.map(h=>`<div class="allocation-item"><div class="allocation-item-top"><span><i></i>${h.symbol}</span><strong>${weight(h.weight)}</strong></div><p>${Math.abs(h.leverage)}倍${h.underlying==='SOXX'?'半导体':'纳指'}${h.leverage<0?'反向':''}工具 · 资金权重</p></div>`).join('')+`<div class="allocation-item cash"><div class="allocation-item-top"><span><i></i>${current.cash<0?'融资负债':'BIL'}</span><strong>${weight(Math.abs(current.cash))}</strong></div><p>${current.cash<0?'占净资产比例':'现金类工具 · 资金权重'}</p></div>`;
  $('#exposure-formula').textContent = current.configSnapshot?current.formula:
    current.holdings.length?`${holdingText(current)} × ${current.holdings[0].leverage} ≈ ${fmt(current.exposure,2)}倍`:'权益工具 0% → 底层敞口 0倍';
  heldCompare(current);
  renderReasons(current);
}

function renderHoldings(current){
  const registered=registeredAllocation();
  const strategies=registered?[...DATA.strategies,registered]:DATA.strategies;
  $('#holdings-table').innerHTML = strategies.map(s=>{
    const active=s.id===current?.id;
    return `<tr tabindex="0" role="button" data-strategy="${s.id}" class="${active?'selected':''}" aria-haspopup="dialog" aria-controls="strategy-dialog" aria-label="查看${escapeHTML(displayName(s))}的具体策略、仓位与依据"><td>${escapeHTML(displayName(s))}${active?'<span class="row-arrow">↗</span>':''}</td><td>${holdingText(s)}</td><td>${s.cash<0?'融资 '+weight(-s.cash):weight(s.cash)}</td><td><strong>${fmt(s.exposure,2)}×</strong></td><td>${escapeHTML(s.signalDate || DATA.meta.signalDate)}</td><td>${escapeHTML(s.reasons.filter(r=>r.active&&r!==s.reasons[0]&&r.title).map(r=>r.title).join('、') || s.state)}</td></tr>`;
  }).join('');
  if(registeredStrategy&&!registered)$('#holdings-table').insertAdjacentHTML('beforeend',`<tr><td>${escapeHTML(registeredStrategy.name)}</td><td colspan="5">等待已核验的目标仓位</td></tr>`);
  $$('[data-strategy]').forEach(row=>{
    const activate=()=>{
      const s=strategies.find(s=>s.id===row.dataset.strategy);
      allocationFamily=s.configSnapshot?'custom':s.family;
      if(s.configSnapshot)renderAllocation();
      else{selection.family=s.family;selection.risk=s.risk;historySource='original';render();}
      strategyDetails.open(s,`[data-strategy="${s.id}"]`);
    };
    row.addEventListener('click',activate);
    row.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activate();}});
  });
}

const x2=n=>`${fmt(n,2).replace(/\.?0+$/,'')}×`;
function holdingSentence(s){
  const parts=s.holdings.map(h=>`${h.symbol} ${weight(h.weight)}`);
  if(s.cash>1e-9)parts.push(`BIL ${weight(s.cash)}`);
  const underlying=s.selection==='SOXX'?'半导体':'纳指';
  return `当前持有 <b>${escapeHTML(parts.join(' + ')||'BIL 100%')}</b>${s.cash<-1e-9?`（融资 ${weight(-s.cash)}）`:''}，相当于 <b>${x2(s.exposure)} ${underlying}</b>底层敞口。`;
}
function stepText(step){
  const v=step.value;
  if(step.kind==='target')return {node:x2(v),text:`${step.label}：目标 ${x2(v)}`};
  if(step.kind==='ladder')return {node:x2(step.after),text:`蓝点分批第 ${step.count}/${step.steps} 批，上限 ${x2(step.cap)}`};
  if(step.kind==='cap')return {node:x2(step.after),text:`${step.label}：上限 ${x2(v)}`};
  if(step.kind==='volatilityCap')return {node:x2(step.after),text:`CCC 极端压力封顶：min(${step.maxExposure}×, ${fmt(step.riskBudget*100,0)}% ÷ ${step.monitorAsset} 10日波动率 ${fmt(step.volatility*100,1)}%) = ${x2(v)}`};
  return {node:x2(step.after),text:v===0?`${step.label}：清仓`:`${step.label}：× ${fmt(v,2).replace(/\.?0+$/,'')}`};
}
function chainMarkup(base,baseLabel,nodes){
  return `<div class="position-chain"><span class="chain-node"><small>${escapeHTML(baseLabel)}</small><b>${x2(base)}</b></span>${nodes.map((n,i)=>`<span class="chain-arrow">→</span><span class="chain-node${i===nodes.length-1?' final':''}"><small>${escapeHTML(n.label)}</small><b>${n.value}</b></span>`).join('')}</div>`;
}
const reasonCard=(title,status,detail,cls='active')=>`<div class="reason ${cls}"><div><h4>${escapeHTML(title)}${status?`<span class="tiny-status">${escapeHTML(status)}</span>`:''}</h4><p>${escapeHTML(detail)}</p></div></div>`;
const firstSentence=t=>String(t||'').split(/(?<=。)/)[0];
const tidyNumbers=t=>String(t||'').replace(/(-?\d+\.\d{3,})(%|×)?/g,(m,n,u='')=>Number(n).toFixed(2).replace(/\.?0+$/,'')+u);
function bbSentence(t){
  const m=/BB ([\d.]+)% · BB200 ([\d.]+)% · BB10 ([\d.]+)%。确认 (是|否)，回落 (是|否)/.exec(t||'');
  if(!m)return tidyNumbers(t);
  return `BB 利差 ${m[1]}%（200日线 ${Number(m[2]).toFixed(2)}%，10日线 ${Number(m[3]).toFixed(2)}%）：${m[4]==='是'?'已确认 CCC 高于线信号':'未确认 CCC 高于线信号'}，${m[5]==='是'?'已回落':'未回落'}。`;
}
function customReasons(s){
  const reasons=(s.reasons||[]).map(r=>r.detail),find=pre=>reasons.find(t=>t.startsWith(pre));
  const bd=s.allocationBreakdown||{steps:[],skipped:[]},steps=bd.steps||[],skipped=bd.skipped||[];
  const asset=s.selection||'QQQ',base=bd.baseExposure??s.baseExposure;
  const rule=steps[0]&&!['熊市闸门','回撤闸'].includes(steps[0].label)?steps[0]:null;
  const capStep=steps.find(x=>x.kind==='volatilityCap');
  const why=steps.length?steps.map(x=>stepText(x).text).join('；'):`没有预警生效，按常态 ${x2(base)} 持有`;
  let html=`<p class="position-summary">${holdingSentence(s)}<br>原因：${escapeHTML(why)}。</p>`;
  html+=chainMarkup(base,`常态 ${asset}`,steps.map(x=>({label:x.kind==='volatilityCap'?'压力封顶':x.label,value:stepText(x).node})));
  html+='<p class="reason-group-title">决定仓位的规则</p>';
  const momentum=find('选品方法');
  html+=reasonCard(`常态起点：${asset} ${x2(base)}`,'基准',momentum?tidyNumbers(momentum.replace(/^选品方法 /,'动量选品（').replace(/。 /,'）：').replace(/\s+/g,' ')):`固定持有 ${asset} 底层。`,'');
  for(const step of steps){
    if(step.kind==='volatilityCap'){
      const release=reasons.find(t=>t.startsWith('CCC压力位蓝点限制'))||'';
      const releaseNote=/解除封顶另需[^。]*。/.exec(release)?.[0]||'';
      html+=reasonCard('CCC 极端压力封顶','当前生效',`CCC 252日分位 ≥ 95，所有多头目标都受波动率上限约束：${stepText(step).text.replace('CCC 极端压力封顶：','')}。目标从 ${x2(step.before)} 降到 ${x2(step.after)}，蓝点和抄底也不能越过此上限。${releaseNote}压力解除即撤销上限。`);
    }else if(step===rule){
      const detail=reasons.find(t=>t.startsWith(step.label+'：')||t.startsWith(step.label+'（'))||stepText(step).text;
      html+=reasonCard(`${step.label}：${stepText(step).text.replace(step.label+'：','')}`,'已采用',detail);
    }else html+=reasonCard(stepText(step).text,'当前生效',firstSentence(find(step.label))||'');
  }
  if(skipped.length){
    html+='<p class="reason-group-title">同时生效但未采用</p>';
    html+=reasonCard(skipped.map(x=>`${x.label} ${x.kind==='multiply'?'× '+x.value:x.kind==='target'?'目标 '+x2(x.value):''}`).join('、'),'未采用',
      `${skipped.map(x=>`${x.label}（优先级 ${x.priority}）${x.reason}`).join('；')}。${rule?`同日只采用优先级最高的规则：${rule.label}。`:''}`,'muted');
  }
  const context=[];
  const gate=find('熊市闸门');
  if(gate&&!steps.some(x=>x.label==='熊市闸门')){
    const m=/乘数 = [^=；]*= ([\d.]+)/.exec(gate)?.[1]||/常态多头乘数为0/.test(gate)&&'0';
    context.push(`熊市闸门${m?`乘数 ${fmt(Number(m),2)}`:''}：${rule&&/抄底|GFSI|vix/.test(rule.label+(find(rule.label)||''))?'抄底仓位不受闸门影响':'未作用于本次目标'}。`);
  }
  const yellow=reasons.find(t=>t.startsWith('黄点'));if(yellow)context.push(tidyNumbers(firstSentence(yellow)));
  const bb=find('BB ');if(bb)context.push(bbSentence(bb));
  const blue=reasons.find(t=>/蓝点分批(生效|候选)/.test(t)&&!steps.some(x=>x.kind==='ladder'));if(blue)context.push(firstSentence(blue));
  if(context.length){html+='<p class="reason-group-title">背景状态（不改变本次仓位）</p>';html+=reasonCard('其他规则的当前状态','',context.join(' '),'muted');}
  html+=`<details class="all-rules"><summary>查看完整持仓依据（${reasons.length} 条） <span>＋</span></summary><div>${reasons.map(t=>`<p>${escapeHTML(t)}</p>`).join('')}</div></details>`;
  return html;
}
function originalReasons(s){
  const base=s.reasons[0];
  const timing=s.reasons.filter(r=>['红点窗口','黄点锁仓'].includes(r.title));
  const timingActive=timing.some(r=>r.matched);
  const creditReasons=s.reasons.filter(r=>r.active&&r!==base&&!['红点窗口','黄点锁仓'].includes(r.title));
  const why=[timingActive?`最优拟合离场约束生效（${timing.filter(r=>r.matched).map(r=>r.title).join('、')}）`:'',
    ...creditReasons.map(r=>r.title),!timingActive&&!creditReasons.length?'没有预警或风控生效，按常态持有':''].filter(Boolean).join('；');
  let html=`<p class="position-summary">${holdingSentence(s)}<br>原因：${escapeHTML(why)}。${timingActive?'':'最优拟合当前不限制参与。'}</p>`;
  const steps=[
    {title:s.family==='simple'?`常态起点：纳指 ${x2(s.baseExposure)}`:`常态起点：动量选品后 ${x2(s.baseExposure)}`,detail:base.detail,cls:'',status:'基准'},
    {title:timingActive?'最优拟合：离场约束生效':'最优拟合：允许参与',detail:timing.map(r=>r.detail).join(' '),cls:timingActive?'active':'muted',status:timingActive?'当前生效':'未限制'},
    ...(creditReasons.length?creditReasons.map(r=>({title:r.title,detail:r.detail,cls:'active',status:'当前生效'})):[{title:'信用与其他风控：无额外限制',detail:'当前没有生效的风控乘数。',cls:'muted',status:'未限制'}])
  ];
  html+=steps.map(x=>reasonCard(x.title,x.status,x.detail,x.cls)).join('');
  html+=`<details class="all-rules"><summary>查看全部 ${s.reasons.length} 项规则 <span>＋</span></summary><div>${s.reasons.map(r=>`<p><strong>${escapeHTML(r.title)}${r.active?' · 生效':''}</strong>${escapeHTML(r.detail)}</p>`).join('')}</div></details>`;
  return html;
}
function renderReasons(s) {
  $('#reason-list').innerHTML=s.configSnapshot?customReasons(s):originalReasons(s);
  $('#reason-result').textContent = `→  ${s.formula}`;
}

function loadHistoryDetails() {
  if (historyLoadState !== 'idle') return;
  historyLoadState = 'loading';
  fetch('./history-positions.json?v='+encodeURIComponent((researchVersion||'')+'-trade-reasons')).then(r => {if(!r.ok)throw new Error('历史持仓读取失败');return r.json();}).then(data => {
    if(data.schemaVersion !== 1 || !data.strategies || (researchVersion&&data.meta?.researchVersion!==researchVersion))throw new Error('历史持仓格式无效');
    HISTORY_DETAILS=data;historyLoadState='ready';renderHistory();
  }).catch(error => {historyLoadState='error';renderHistory();});
}
function renderAnnotationControls(collection) {
  const container=$('#annotation-filter-groups');
  if(!container.dataset.ready){
    const groups=[['trade','仓位变化'],['fit','最优拟合'],['credit','信用风险'],['gfsi','GFSI']];
    const icons={buy:'▲',sell:'▼',add:'⊕',reduce:'⊖',red:'●',red_ad:'○',blue:'●',blue_soft:'○',yellow:'◆',ccc_top:'警',ccc_bot:'缓',ccc_stress:'高',ccc_above:'偏'};
    container.innerHTML=groups.map(([group,label])=>`<div class="annotation-filter-row" data-annotation-group="${group}"><span class="annotation-group-label">${label}</span><div>${ModelAnnotations.TYPES.filter(t=>t.group===group).map(t=>`<label class="annotation-filter" style="--annotation-color:${t.color}"><input type="checkbox" data-annotation-filter="${t.id}" checked><i aria-hidden="true">${icons[t.id]||'●'}</i><span>${escapeHTML(t.label)}</span><small data-annotation-count="${t.id}">—</small></label>`).join('')}</div></div>`).join('');
    container.dataset.ready='true';
  }
  $('[data-annotation-group="gfsi"]').hidden=historySource!=='custom';
  $$('[data-annotation-filter]').forEach(input=>input.checked=annotationFilters.has(input.dataset.annotationFilter));
  $$('[data-annotation-count]').forEach(el=>{el.textContent=el.dataset.annotationCount==='gfsi'||HISTORY_DETAILS?.modelAnnotations?(collection.counts[el.dataset.annotationCount]||0):'—';});
  $('#annotation-status').textContent=HISTORY_DETAILS?.modelAnnotations?`本区间显示 ${collection.trades.length} 个仓位变动标记、${collection.events.length} 个模型标记、${collection.intervals.length} 段信用状态。`:'正在载入历史特殊点位…';
}
function loadDailyHistory(){
  if(dailyHistoryState!=='idle')return;
  dailyHistoryState='loading';
  fetch('./history-daily.json'+(researchVersion?'?v='+encodeURIComponent(researchVersion):'')).then(r=>{if(!r.ok)throw new Error('日线净值读取失败');return r.json();}).then(d=>{
    if(d.schemaVersion!==1||(researchVersion&&d.meta?.researchVersion!==researchVersion)||d.dates?.length<2||d.benchmark?.length!==d.dates.length||DATA.strategies.some(s=>d.strategies?.[s.id]?.length!==d.dates.length))throw new Error('日线净值格式无效');
    DAILY_HISTORY=d;dailyHistoryState='ready';renderHistory();
  }).catch(()=>{dailyHistoryState='error';renderHistory();});
}
function attachHistoryRangeControls(){
  const schedule=()=>{if(rangeFrame)return;rangeFrame=requestAnimationFrame(()=>{rangeFrame=null;renderHistory();});};
  for(const [id,side]of [['history-range-start','first'],['history-range-end','last']])$('#'+id).addEventListener('input',e=>{
    if(!chartRange)return;const n=chartRangeDates.length;let v=Number(e.target.value);
    if(side==='first')chartRange.first=Math.max(0,Math.min(chartRange.last-1,v));else chartRange.last=Math.min(n-1,Math.max(chartRange.first+1,v));
    schedule();
  });
  for(const [id,side]of [['history-range-from','start'],['history-range-to','end']])$('#'+id).addEventListener('change',e=>{
    if(!chartRange||!e.target.value)return;
    const a=chartRangeDates[chartRange.first],b=chartRangeDates[chartRange.last];
    Object.assign(chartRange,HistoryChart.rangeIndices(chartRangeDates,side==='start'?e.target.value:a,side==='end'?e.target.value:b,side));renderHistory();
  });
  $('#history-range-reset').addEventListener('click',()=>{if(!chartRange)return;chartRange.first=0;chartRange.last=chartRangeDates.length-1;renderHistory();});
}
function chartPresets(dates){
  return {...DATA.windows,outOfSample:{start:DATA.windows.inSample.end,end:dates.at(-1)},
    full:{start:dates[0],end:dates.at(-1)}};
}
function syncChartPresets(dates,presets,range,selector,attribute){
  $$(selector).forEach(button=>{
    const preset=presets[button.dataset[attribute]];
    const first=dates.findIndex(d=>d>=preset.start),last=dates.findLastIndex(d=>d<=preset.end);
    button.disabled=first<0||last<=first;
    button.title=button.disabled?'此区间至少需要两个已核验交易日':`${dates[first]} — ${dates[last]}`;
    const active=!button.disabled&&dates[first]===range.start&&dates[last]===range.end;
    button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);
  });
}
function currentChartRange(dates,key,initial){
  const followEnd=chartRange?.key===key&&chartRange.last===chartRangeDates.length-1
    &&dates.length>chartRangeDates.length&&dates[chartRange.last]===chartRangeDates.at(-1)&&initial.end===dates.at(-1);
  chartRangeDates=dates;
  if(followEnd)chartRange.last=dates.length-1;
  if(!chartRange||chartRange.key!==key)chartRange={key,...HistoryChart.rangeIndices(dates,initial.start,initial.end)};
  const first=Math.max(0,Math.min(dates.length-2,chartRange.first)),last=Math.max(first+1,Math.min(dates.length-1,chartRange.last));
  Object.assign(chartRange,{first,last,start:dates[first],end:dates[last]});
  for(const [id,value]of [['history-range-start',first],['history-range-end',last]]){const el=$('#'+id);el.disabled=false;el.max=dates.length-1;el.value=value;el.setAttribute('aria-valuetext',dates[value]);}
  for(const [id,value]of [['history-range-from',dates[first]],['history-range-to',dates[last]]]){const el=$('#'+id);el.disabled=false;el.min=dates[0];el.max=dates.at(-1);el.value=value;}
  const track=$('.history-range-track');track.style.setProperty('--range-start',first/(dates.length-1)*100+'%');track.style.setProperty('--range-end',last/(dates.length-1)*100+'%');
  $('#history-range-status').textContent=`${dates[first]} — ${dates[last]} · ${last-first+1} 个交易日`;
  return{start:dates[first],end:dates[last]};
}
function topFiveDrawdownMetric(m,b){
  const value=metrics=>Number.isFinite(metrics.topFiveDrawdownMean)?pct(metrics.topFiveDrawdownMean,2):'—';
  return{label:'前5大回撤均值',value:value(m),note:'QQQ '+value(b),
    title:'取所选区间内最深的 5 次独立回撤，包含区间末尚未修复的回撤。不足 5 次时按实际次数计算。'};
}
function renderHistoryMetrics(metrics){
  $('#history-metrics').innerHTML=metrics.map(({label,value,note,title})=>{
    const hint=title?` title="${escapeHTML(title)}"`:'';
    return `<div class="history-metric"${hint}><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
  }).join('');
}
function renderRangeMetrics(m,b,note){
  const value=(n,d=1)=>Number.isFinite(n)?fmt(n,d):'—';
  renderHistoryMetrics([
    {label:'区间年化收益',value:pct(m.cagr),note:'QQQ '+pct(b.cagr)},
    {label:'区间最大回撤',value:pct(m.mdd),note:'QQQ '+pct(b.mdd)},
    topFiveDrawdownMetric(m,b),
    {label:'区间夏普比率',value:value(m.sharpe,2),note:'QQQ '+value(b.sharpe,2)},
    {label:'区间年换手率',value:value(m.turn_yr)+'×',note}
  ]);
}
function renderDrawdownSummary(drawdowns,date,current){
  const el=$('#drawdown-summary');
  const latest=`<p class="drawdown-summary-note">截至 ${escapeHTML(date)} · 区间末回撤 <strong>${pct(current,2)}</strong></p>`;
  if(!drawdowns.length){el.innerHTML=latest+'<p>所选区间未出现净值回撤。</p>';return;}
  el.innerHTML=latest+`<strong class="drawdown-summary-title">区间回撤排名</strong><p class="drawdown-summary-note">底色覆盖峰值到谷底；回到前高前的下跌计为同一段。</p><ol class="drawdown-rank-list">${drawdowns.map((d,i)=>`<li class="history-dd--${i+1}"><span class="drawdown-rank-badge">第 ${i+1} 名</span><strong>${pct(d.value,2)}</strong><span class="drawdown-dates">${escapeHTML(d.peakDate)} → ${escapeHTML(d.troughDate)}</span><small>${d.recoveryDate?'修复 '+escapeHTML(d.recoveryDate):'区间内尚未修复'}</small></li>`).join('')}</ol>`;
}
function renderOriginalRange(current,detail){
  const d=HistoryChart.extendDailyHistory(DAILY_HISTORY,detail,researchExtension,current.id);
  detail=d.detail;
  const end=d.dates.at(-1);
  const presets=chartPresets(d.dates);
  const range=currentChartRange(d.dates,'original',presets[selection.window]);
  const baseEnd=DAILY_HISTORY.dates.at(-1);
  $('#history-live-status').textContent=end>baseEnd
    ?`行情截至 ${end} · 组合信号截至 ${d.signalThrough} · ${baseEnd} 后按已发布信号续算`
    :`行情截至 ${baseEnd} · 等待日更续算`;
  const a=chartRange.first,b=chartRange.last;
  const strategy=d.dates.slice(a,b+1).map((date,i)=>({date,nav:d.nav[a+i]})),benchmark=d.dates.slice(a,b+1).map((date,i)=>({date,nav:d.benchmark[a+i]}));
  const m=HistoryChart.summarize(strategy,detail.trades),bm=HistoryChart.summarize(benchmark);
  syncChartPresets(d.dates,presets,range,'[data-window]','window');
  $('#history-title').innerHTML=`${displayName(current)} <span>vs 持有 QQQ</span>`;
  renderRangeMetrics(m,bm,`${m.rebalanceDays} 次调仓 · 所选区间`);
  const annotations=HISTORY_DETAILS.modelAnnotations,collection=ModelAnnotations.collect(annotations,detail,range,annotationFilters);renderAnnotationControls(collection);
  $('#chart-period').textContent=`${range.start} — ${range.end}`;renderDrawdownSummary(m.drawdowns,range.end,m.currentDrawdown);
  drawChart(strategy,benchmark,detail,m.drawdowns,collection,annotations);
}
function renderHistory() {
  const isCustom=historySource==='custom'&&customResult;
  $$('[data-history-source]').forEach(b=>{b.classList.toggle('active',b.dataset.historySource===historySource);b.setAttribute('aria-pressed',b.dataset.historySource===historySource);});
  $('#history-window-controls').hidden=!!isCustom;
  $('#history-custom-window-controls').hidden=!isCustom;
  $('#history-caveat-copy').textContent=isCustom?'自定义规则由你设定。反复根据历史结果调整参数可能过拟合；源模型设计也参考过历史，2007–16不能视作完全独立样本外。历史回测不保证未来表现。':'十年数据参与了参数选择，属于样本内；2007–16年的信号设计也参考了历史，只能视作半样本外。回撤预算是筛选条件，不能保证未来回撤上限。';
  if(isCustom){renderCustomHistory();return;}
  loadHistoryDetails();loadDailyHistory();
  const current=selected(), key=DATA.windows[selection.window]?selection.window:'inSample';
  if(DAILY_HISTORY&&HISTORY_DETAILS?.strategies[current.id]){renderOriginalRange(current,HISTORY_DETAILS.strategies[current.id]);return;}
  for(const id of ['history-range-start','history-range-end','history-range-from','history-range-to'])$('#'+id).disabled=true;
  $('#history-range-status').textContent=dailyHistoryState==='error'?'逐日净值加载失败，请刷新重试。':'正在加载完整逐日净值与持仓记录…';
  $('#history-live-status').textContent='';
  $$('[data-window]').forEach(button=>{button.disabled=!DATA.windows[button.dataset.window];const active=button.dataset.window===key;button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});
  $('#history-title').innerHTML = `${displayName(current)} <span>vs 持有 QQQ</span>`;
  const m=current.metrics[key],b=DATA.benchmark.metrics[key];
  renderHistoryMetrics([
    {label:'年化收益',value:pct(m.cagr),note:`QQQ ${pct(b.cagr)}`},
    {label:'最大回撤',value:pct(m.mdd),note:`QQQ ${pct(b.mdd)}`},
    topFiveDrawdownMetric(m,b),
    {label:'夏普比率',value:fmt(m.sharpe,2),note:`QQQ ${fmt(b.sharpe,2)}`},
    {label:'年换手率',value:`${fmt(m.turn_yr)}×`,note:key==='inSample'?'十年窗 · 样本内':'2007–16 · 半样本外'}
  ]);
  const range=DATA.windows[key];
  $('#chart-period').textContent=`${range.start} — ${range.end}`;
  const filter=history=>history.filter(p=>p.date>=range.start&&p.date<=range.end);
  loadHistoryDetails();
  const detail=HISTORY_DETAILS?.strategies[current.id];
  const drawdown=detail?.windows[key];
  const annotations=HISTORY_DETAILS?.modelAnnotations;
  const collection=ModelAnnotations.collect(annotations,detail,range,annotationFilters);
  const allMarks=ModelAnnotations.collect(annotations,detail,range,new Set(ModelAnnotations.TYPES.map(t=>t.id)));
  renderAnnotationControls(collection);
  const strategy=ModelAnnotations.addPoints(HistoryChart.mergeLandmarks(filter(current.history),drawdown),detail,allMarks.dates,false);
  const benchmarkLandmarks=drawdown?{...drawdown,peakNav:detail.points[drawdown.peakDate].benchmarkNav,troughNav:detail.points[drawdown.troughDate].benchmarkNav}:null;
  const benchmark=ModelAnnotations.addPoints(HistoryChart.mergeLandmarks(filter(DATA.benchmark.history),benchmarkLandmarks),detail,allMarks.dates,true);
  $('#drawdown-summary').textContent=historyLoadState==='error'||dailyHistoryState==='error'?'逐日净值或持仓资料加载失败，刷新页面后可重试回撤排名。':'正在计算区间内前三大回撤…';
  drawChart(strategy, benchmark,detail,[],collection,annotations);
}

function renderCustomHistory() {
  const result = customResult, detail = result.details;
  const dates=result.history.map(point=>point.date),windows=chartPresets(dates);
  if(customChartWindow==='outOfSample'&&dates.at(-1)<=windows.inSample.end)customChartWindow='inSample';
  const range=currentChartRange(dates,'custom',windows[customChartWindow]);
  syncChartPresets(dates,windows,range,'[data-custom-chart-window]','customChartWindow');
  const {end,signalThrough}=result.sourceMeta;
  $('#history-live-status').textContent=signalThrough
    ?`行情截至 ${end} · 组合信号截至 ${signalThrough} · 其后沿用最新完整目标`
    :`行情截至 ${end} · 等待日更续算`;
  const strategy=result.history.slice(chartRange.first,chartRange.last+1),benchmark=result.benchmark.slice(chartRange.first,chartRange.last+1);
  const m=HistoryChart.summarize(strategy,detail.trades),b=HistoryChart.summarize(benchmark);
  $('#history-title').innerHTML=`${escapeHTML(result.config.name)} <span>自定义 vs 持有 QQQ</span>`;
  renderRangeMetrics(m,b,`${m.rebalanceDays} 次实际调仓 · 所选区间`);
  $('#chart-period').textContent=`${range.start} — ${range.end}`;
  loadHistoryDetails();
  const sourceAnnotations=HISTORY_DETAILS?.modelAnnotations||{},blueUnlock=result.config.rules.find(r=>r.id==='yellow').unlock.blueEnabled;
  const customDescriptions={yellow:'最优拟合趋势下跌预警；自定义黄点按已启用的TDC、价格修复或实心蓝点条件解锁，不按持续天数结束。',blue:blueUnlock?'最优拟合实心蓝点；本次设置启用永久解除黄点锁定，解锁与是否实际抄底分开判断。':'最优拟合实心蓝点；本次设置未启用蓝点解除黄点锁定，操作依本次设置。',blue_soft:'最优拟合空心蓝点；不触发实心蓝点永久解锁，仓位依本次设置。'};
  const gfsiEvents=result.gfsiDates.map(date=>({date,type:'gfsi',label:'GFSI',description:'GFSI 模型发布的底部信号。'}));
  const annotations={...sourceAnnotations,events:[...(sourceAnnotations.events||[]).map(e=>customDescriptions[e.type]?{...e,description:customDescriptions[e.type]}:e),...gfsiEvents],readings:customReadings};
  const collection=ModelAnnotations.collect(annotations,detail,range,annotationFilters);renderAnnotationControls(collection);
  $('#annotation-status').textContent=`自定义回测选区显示 ${collection.trades.length} 个仓位变动标记、${collection.events.length} 个模型标记。`;
  renderDrawdownSummary(m.drawdowns,range.end,m.currentDrawdown);
  drawChart(strategy,benchmark,detail,m.drawdowns,collection,annotations,result.config);
}

function annotationMarkup(collection,normalized,plot) {
  const {x,y,width,height,pad}=plot,plotBottom=height-pad.bottom;
  const specs=Object.fromEntries(ModelAnnotations.TYPES.map(t=>[t.id,t]));
  const ySlots={red:282,red_ad:289,yellow:296,blue:303,blue_soft:310,gfsi:317,ccc_top:329,ccc_bot:338,ccc_stress_on:347,ccc_stress_off:347,ccc_above_on:356,ccc_above_off:356};
  const eventFilter=type=>type.startsWith('ccc_stress')?'ccc_stress':type.startsWith('ccc_above')?'ccc_above':type;
  const targets=[];
  let background='',tracks=`<g class="model-annotation-tracks"><rect x="${pad.left}" y="274" width="${width-pad.left-pad.right}" height="42" rx="3" class="fit-track-bg"/><rect x="${pad.left}" y="322" width="${width-pad.left-pad.right}" height="43" rx="3" class="credit-track-bg"/><text x="3" y="299" class="annotation-track-label">拟合</text><text x="3" y="348" class="annotation-track-label">信用</text>`;
  for(const interval of collection.intervals){
    const left=x(interval.clipStart),right=x(interval.clipEnd),color=specs[interval.type]?.color||'#c2a879';
    if(interval.type==='ccc_stress')background+=`<rect class="credit-pressure-shade" data-pressure-start="${interval.start}" x="${left}" y="${pad.top}" width="${Math.max(1,right-left)}" height="${plotBottom-pad.top}"/>`;
    const ty=interval.type==='ccc_stress'?324:354,th=interval.type==='ccc_stress'?27:8;
    tracks+=`<rect class="credit-state-band ${interval.type}" data-state-start="${interval.start}" x="${left}" y="${ty}" width="${Math.max(1,right-left)}" height="${th}" fill="${color}"><title>${escapeHTML(interval.label)}</title></rect>`;
    if(right-left>115)tracks+=`<text x="${left+6}" y="${interval.type==='ccc_stress'?341:361}" class="credit-band-label">${escapeHTML(interval.label)}</text>`;
  }
  for(const event of collection.events){
    const cx=x(event.date),cy=ySlots[event.type]||338,color=specs[eventFilter(event.type)]?.color||'#a4b69a';
    let shape='';
    if(event.type==='ccc_top')shape=`<path d="M${cx-3.8},${cy-3} L${cx+3.8},${cy-3} L${cx},${cy+4} Z" fill="${color}"/>`;
    else if(event.type==='ccc_bot'||event.type==='gfsi')shape=`<path d="M${cx-3.8},${cy+3} L${cx+3.8},${cy+3} L${cx},${cy-4} Z" fill="${color}"/>`;
    else if(event.type==='yellow'||event.type.startsWith('ccc_stress'))shape=`<path d="M${cx},${cy-3.8} L${cx+3.8},${cy} L${cx},${cy+3.8} L${cx-3.8},${cy} Z" fill="${event.type.endsWith('_off')?'white':color}" stroke="${color}" stroke-width="1"/>`;
    else if(event.type.startsWith('ccc_above'))shape=`<rect x="${cx-2.7}" y="${cy-2.7}" width="5.4" height="5.4" fill="${event.type.endsWith('_off')?'white':color}" stroke="${color}" stroke-width=".9"/>`;
    else shape=`<circle cx="${cx}" cy="${cy}" r="2.7" fill="${event.type==='red_ad'||event.type==='blue_soft'?'#fbfcf8':color}" stroke="${color}" stroke-width="1.1"/>`;
    tracks+=`<g class="model-signal-marker" data-event-date="${event.date}" data-event-type="${event.type}"><title>${escapeHTML(event.label)} · ${event.date}</title>${shape}</g>`;
    targets.push({date:event.date,x:cx,y:cy});
  }
  tracks+='</g>';
  const pointMap=new Map(normalized.map(p=>[p.date,p]));
  const byDate=new Map();for(const trade of collection.trades){if(!byDate.has(trade.date))byDate.set(trade.date,[]);byDate.get(trade.date).push(trade);}
  let trades='';
  for(const [date,items] of byDate){const point=pointMap.get(date);if(!point)continue;const anchorX=x(date),anchorY=y(point.value);
    items.forEach((trade,index)=>{const cx=anchorX+(index-(items.length-1)/2)*8,up=trade.type==='buy'||trade.type==='add',cy=Math.max(pad.top+6,Math.min(plotBottom-6,anchorY+(up?-13:13))),color=specs[trade.type]?.color||'#7f9d74',border=trade.inverse?'#916b9d':color;
      let shape='';
      if(trade.type==='buy')shape=`<path d="M${cx-3.8},${cy+3.2} L${cx+3.8},${cy+3.2} L${cx},${cy-4.2} Z" fill="${color}" stroke="${border}" stroke-width=".9"/>`;
      else if(trade.type==='sell')shape=`<path d="M${cx-3.8},${cy-3.2} L${cx+3.8},${cy-3.2} L${cx},${cy+4.2} Z" fill="${color}" stroke="${border}" stroke-width=".9"/>`;
      else shape=`<circle cx="${cx}" cy="${cy}" r="3.5" fill="#fff" stroke="${border}" stroke-width="1.2"/><path d="M${cx-2},${cy} L${cx+2},${cy}${trade.type==='add'?` M${cx},${cy-2} L${cx},${cy+2}`:''}" fill="none" stroke="${color}" stroke-width="1.1"/>`;
      trades+=`<g class="portfolio-trade-marker${trade.inverse?' inverse':''}" data-trade-date="${date}" data-trade-type="${trade.type}" data-trade-symbol="${escapeHTML(trade.symbol)}"><path d="M${anchorX},${anchorY} L${cx},${cy}" class="trade-marker-stem"/>${shape}</g>`;
      targets.push({date,x:cx,y:cy,trade:true});
    });
  }
  return{background,tracks,trades,targets};
}

function drawChart(series,benchmark,details,drawdowns,collection,annotations,customConfig=null) {
  $('#chart-tooltip').hidden=true;
  $('#chart-tooltip').classList.remove('pinned');
  const svg=$('#nav-chart');
  if(!series.length||!benchmark.length) {svg.innerHTML='<text x="50" y="100">当前区间无净值数据</text>';return;}
  const width=1000,height=380,pad={left:40,right:22,top:drawdowns.length?38:18,bottom:131};
  svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
  const normalized=series.map(p=>({...p,value:p.nav/series[0].nav}));
  const bench=benchmark.map(p=>({...p,value:p.nav/benchmark[0].nav}));
  const t0=Date.parse(series[0].date),t1=Date.parse(series.at(-1).date);
  const values=[...normalized,...bench].map(p=>Math.log(p.value));
  let low=Math.min(...values),high=Math.max(...values);const margin=Math.max((high-low)*.09,.01);low-=margin;high+=margin;
  const x=date=>pad.left+(Date.parse(date)-t0)/(t1-t0)*(width-pad.left-pad.right);
  const y=value=>height-pad.bottom-(Math.log(value)-low)/(high-low)*(height-pad.top-pad.bottom);
  const path=points=>points.map((p,i)=>`${i?'L':'M'}${x(p.date).toFixed(2)},${y(p.value).toFixed(2)}`).join(' ');
  const ticks=[.25,.5,1,2,3,5,10,20,50,100,200,500,1000].filter(v=>Math.log(v)>=low&&Math.log(v)<=high);
  const startYear=Number(series[0].date.slice(0,4)),endYear=Number(series.at(-1).date.slice(0,4));
  const years=[];for(let yr=startYear;yr<=endYear;yr+=2){const date=yr===startYear?series[0].date:`${yr}-01-01`;years.push({date,label:yr});}
  const left=pad.left,right=width-pad.right,plotBottom=height-pad.bottom,badgeWidth=94,gap=6;
  const bands=drawdowns.map((d,i)=>({d,rank:i+1,start:x(d.peakDate),end:x(d.troughDate)}));
  const rail=bands.map(b=>({...b,center:(b.start+b.end)/2})).sort((a,b)=>a.center-b.center);
  for(let i=0;i<rail.length;i++)rail[i].labelX=Math.max(rail[i].center-badgeWidth/2,i?rail[i-1].labelX+badgeWidth+gap:left);
  for(let i=rail.length-1;i>=0;i--)rail[i].labelX=Math.min(rail[i].labelX,i<rail.length-1?rail[i+1].labelX-badgeWidth-gap:right-badgeWidth);
  const drawdownShades=bands.map(({rank,start,end})=>`<rect class="history-dd-shade history-dd--${rank}" data-drawdown-rank="${rank}" x="${start}" y="${pad.top}" width="${Math.max(2,end-start)}" height="${plotBottom-pad.top}"/>`).join('');
  const drawdownLabels=rail.map(({d,rank,center,labelX})=>`<g class="history-dd-label history-dd--${rank}"><path d="M${labelX+badgeWidth/2},29 L${center},${pad.top}"/><rect x="${labelX}" y="7" width="${badgeWidth}" height="22" rx="5"/><text x="${labelX+badgeWidth/2}" y="22" text-anchor="middle">#${rank}  ${pct(d.value,2)}</text></g>`).join('');
  svg.setAttribute('aria-label','策略与QQQ历史净值。'+drawdowns.map((d,i)=>`第${i+1}大回撤 ${pct(d.value,2)}，峰值 ${d.peakDate}，谷底 ${d.troughDate}。`).join(''));
  const marks=annotationMarkup(collection,normalized,{x,y,width,height,pad});
  const landmarks=new Set(drawdowns.flatMap(d=>[d.peakDate,d.troughDate]));
  const archived=details?normalized.filter(p=>details.points[p.date]||landmarks.has(p.date)):normalized;
  const hoverPoints=archived.length?archived:normalized;
  svg.innerHTML=`<defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#a1b49a" stop-opacity=".13"/><stop offset="100%" stop-color="#a1b49a" stop-opacity="0"/></linearGradient><clipPath id="plot-clip"><rect x="${pad.left}" y="${pad.top}" width="${width-pad.left-pad.right}" height="${height-pad.top-pad.bottom}"/></clipPath></defs>${marks.background}<g clip-path="url(#plot-clip)" aria-hidden="true">${drawdownShades}</g>${drawdownLabels}`+
    ticks.map(v=>`<line class="chart-grid" x1="${pad.left}" y1="${y(v)}" x2="${width-pad.right}" y2="${y(v)}"/><text x="${pad.left-10}" y="${y(v)+3}" text-anchor="end">${v}×</text>`).join('')+
    years.map(p=>`<text x="${x(p.date)}" y="${height-pad.bottom+17}" text-anchor="middle">${p.label}</text>`).join('')+
    `<g clip-path="url(#plot-clip)"><path d="${path(normalized)} L${x(series.at(-1).date)},${height-pad.bottom} L${pad.left},${height-pad.bottom} Z" fill="url(#chart-fill)"/><path class="benchmark-line" d="${path(bench)}"/><path class="chart-line" d="${path(normalized)}"/>${marks.trades}<line id="hover-line" class="hover-line" y1="${pad.top}" y2="${height-pad.bottom}" visibility="hidden"/><circle id="hover-dot" r="3.5" fill="#52785d" stroke="white" stroke-width="2" visibility="hidden"/></g>${marks.tracks}<rect id="chart-hitbox" tabindex="0" role="slider" aria-label="历史净值点，方向键查看当时持仓与依据" aria-valuemin="0" aria-valuemax="${hoverPoints.length-1}" aria-valuenow="0" x="${pad.left}" y="${pad.top}" width="${width-pad.left-pad.right}" height="${height-pad.top-8}" fill="transparent"/>`;
  const hit=$('#chart-hitbox'),tooltip=$('#chart-tooltip');
  hit.setAttribute('aria-describedby','chart-tooltip');
  let activeIndex=-1,pinned=false;
  function placeTooltip(event){
    const gap=12,box=tooltip.getBoundingClientRect();
    let left=event.clientX+16,top=event.clientY+16;
    if(left+box.width>window.innerWidth-gap)left=event.clientX-box.width-16;
    if(top+box.height>window.innerHeight-gap)top=event.clientY-box.height-16;
    tooltip.style.left=`${Math.max(gap,Math.min(left,window.innerWidth-box.width-gap))}px`;
    tooltip.style.top=`${Math.max(gap,Math.min(top,window.innerHeight-box.height-gap))}px`;
  }
  function showIndex(index,event){
    index=Math.max(0,Math.min(hoverPoints.length-1,index));
    const p=hoverPoints[index],b=bench[HistoryChart.nearestIndex(bench,Date.parse(p.date))];
    const entry=collection.byDate[p.date],detail=details?.points[p.date];
    $('#hover-line').setAttribute('x1',x(p.date));$('#hover-line').setAttribute('x2',x(p.date));$('#hover-line').setAttribute('visibility','visible');
    $('#hover-dot').setAttribute('cx',x(p.date));$('#hover-dot').setAttribute('cy',y(p.value));$('#hover-dot').setAttribute('visibility','visible');
    if(index!==activeIndex||tooltip.hidden){
      const trade=entry?.executions[0];
      const change=trade?{trade,previous:detail?.previousTarget??details?.points[trade.signalDate]}:null;
      const annotationsHTML=ModelAnnotations.tooltipHTML(p.date,collection,annotations?.readings?.[p.date]);
      tooltip.innerHTML='<div class="tooltip-pin-bar"><span>点击图中点位固定详情，可滚动阅读</span><button type="button" data-close-chart-detail aria-label="关闭历史详情">×</button></div>'+HistoryChart.tooltipHTML(p,b.value,detail,drawdowns,historyLoadState,annotationsHTML,customConfig,change);
      tooltip.scrollTop=0;
    }
    activeIndex=index;tooltip.hidden=false;
    const marksSummary=[...(entry?.trades||[]).map(t=>`${ModelAnnotations.TYPES.find(type=>type.id===t.type)?.label} ${t.symbol}`),...(entry?.events||[]).map(e=>e.label)].join('，');
    hit.setAttribute('aria-valuenow',index);hit.setAttribute('aria-valuetext',`${p.date}，策略净值 ${fmt(p.value,2)} 倍，${detail?.state||'持仓明细加载中'}${marksSummary?'，'+marksSummary:''}`);
    if(event)placeTooltip(event);
    else {
      const matrix=svg.getScreenCTM();if(matrix){const point=new DOMPoint(x(p.date),y(p.value)).matrixTransform(matrix);placeTooltip({clientX:point.x,clientY:point.y});}
    }
  }
  function hover(event,force=false){
    if(pinned&&!force)return;
    const matrix=svg.getScreenCTM();if(!matrix)return;
    const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    const timestamp=t0+Math.max(0,Math.min(1,(point.x-pad.left)/(width-pad.left-pad.right)))*(t1-t0);
    let index=HistoryChart.nearestIndex(hoverPoints,timestamp);
    const nearby=marks.targets.map(target=>({...target,distance:Math.hypot(target.x-point.x,target.y-point.y)})).filter(target=>target.distance<=8).sort((a,b)=>a.distance-b.distance)[0];
    hit.style.cursor=nearby?.trade?'pointer':'';
    if(nearby)index=HistoryChart.nearestIndex(hoverPoints,Date.parse(nearby.date));
    showIndex(index,event);
  }
  function hide(){pinned=false;tooltip.classList.remove('pinned');tooltip.hidden=true;$('#hover-line').setAttribute('visibility','hidden');$('#hover-dot').setAttribute('visibility','hidden');}
  tooltip.onclick=event=>{if(event.target.closest('[data-close-chart-detail]'))hide();};
  tooltip.onkeydown=event=>{if(event.key==='Escape'){hit.focus();hide();}};
  hit.addEventListener('pointermove',event=>hover(event));
  hit.addEventListener('pointerdown',event=>{hover(event,true);pinned=true;tooltip.classList.add('pinned');});
  hit.addEventListener('pointerleave',event=>{if(!pinned&&event.pointerType!=='touch'&&document.activeElement!==hit)hide();});
  hit.addEventListener('focus',()=>showIndex(activeIndex<0?0:activeIndex));
  hit.addEventListener('blur',()=>{if(!pinned)hide();});
  hit.addEventListener('keydown',event=>{
    if(event.key==='Escape'){hide();return;}
    if(event.key==='Enter'||event.key===' '){event.preventDefault();showIndex(activeIndex<0?0:activeIndex);pinned=true;tooltip.classList.add('pinned');return;}
    let index=activeIndex<0?0:activeIndex;
    if(event.key==='ArrowLeft')index--;else if(event.key==='ArrowRight')index++;else if(event.key==='Home')index=0;else if(event.key==='End')index=hoverPoints.length-1;else return;
    event.preventDefault();showIndex(index);
  });

}

function downloadSnapshot() {
  if(!DATA)return;
  const rows=[['信号日','策略','ETF','目标资金权重','底层敞口倍数','原因']];
  [...DATA.strategies,registeredAllocation()].filter(Boolean).forEach(s=>{[...s.holdings,{symbol:'BIL',weight:s.cash}].forEach(h=>rows.push([s.signalDate,displayName(s),h.symbol,pct(h.weight,4),s.exposure,s.summary]));});
  const csv='\uFEFF'+rows.map(row=>row.map(cell=>'"'+String(cell).replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=`双模型策略_目标持仓_${DATA.meta.signalDate}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  $('#toast').textContent='已导出六种策略的目标持仓与依据';$('#toast').hidden=false;setTimeout(()=>$('#toast').hidden=true,3000);
}


const readableTime = (iso) => {
  if (!iso || Number.isNaN(Date.parse(iso))) return '未提供';
  return new Date(iso).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false, month:'2-digit', day:'2-digit',hour:'2-digit', minute:'2-digit', second:'2-digit' }) + ' 北京时间';
};
function renderMonitor() {
  const m=MONITOR;
  const status=m?.status || 'loading';
  const okay=['ok','healthy','current','synced'].includes(status);
  const degraded=['partial','degraded','blocked','stale','error','offline'].includes(status);
  $('#connection-badge').innerHTML=`<i></i> ${okay?'仓库已连接':degraded?'更新需关注':'正在连接仓库'}`;
  $('#connection-badge').classList.toggle('connection-degraded',degraded);
  $('#monitor-dot').className='monitor-live-dot '+(okay?'healthy':degraded?'degraded':'');
  $('#last-checked').textContent=m?.checkedAt?`最近检查 ${readableTime(m.checkedAt)}`:'首次检查中';
  if (m?.sources?.length) $('#repo-status-grid').innerHTML=m.sources.map(source=>{
    const repo=source.repo || source.repository || (source.id==='credit'?'chaodu211-cell/ccc-spread':'chaodu211-cell/best-weights');
    const url=`https://github.com/${repo}`;
    const state=source.health || source.status || 'unknown';
    const healthy=['ok','healthy','current','synced'].includes(state);
    const sha=source.commitSHA || source.commitSha || source.sha;
    const date=source.observationDate || source.dataDate || source.asOf || source.signalDate || '未提供';
    return `<article class="repo-status"><div class="repo-heading"><a href="${url}" target="_blank" rel="noopener"><span class="github-mark">⌘</span>${escapeHTML(repo.split('/').at(-1))} ↗</a><span class="tag ${healthy?'green':'amber'}">${healthy?'已连接':state==='error'?'读取失败':'需关注'}</span></div><div class="repo-dates"><span>实际观察 / 信号日<strong>${escapeHTML(date)}</strong></span><span>仓库版本<strong>${sha?`<a href="${url}/commit/${encodeURIComponent(sha)}" target="_blank" rel="noopener">${escapeHTML(sha.slice(0,7))} ↗</a>`:'未读取'}</strong></span></div><p>${escapeHTML(source.message || source.note || source.detail || (healthy?'已读取上游发布数据':'保留最后可验证数据'))}</p></article>`;
  }).join('');
  const warnings=[...(m?.warnings || [])].map(w=>typeof w==='string'?w:(w.message||w.reason||JSON.stringify(w)));
  if(status==='loading')warnings.push('首次联网校验尚未完成，页面先展示已保存的完整结果。');
  $('#monitor-warnings').hidden=warnings.length===0;
  $('#monitor-warnings').innerHTML=warnings.map(w=>`<p>◷ ${escapeHTML(w)}</p>`).join('');
  $('#refresh-live').disabled=refreshing;
  $('#refresh-live').textContent=refreshing?'↻ 正在检查':'↻ 检查更新';
}
async function refreshLive() {
  if(refreshing)return;
  refreshing=true;renderMonitor();
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),45000);
  try {
    const response=await fetch(RUNTIME.mode==='github-pages'?(RUNTIME.liveURL||'./daily-live.json'):'./api/live',{cache:'no-store',signal:controller.signal});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);
    const payload=await response.json();
    if(!payload.data?.strategies?.length || !payload.monitor?.checkedAt)throw new Error('上游响应未通过结构校验');
    if(researchVersion&&payload.data.meta?.researchVersion!==researchVersion)throw new Error('日更数据版本尚未同步');
    DATA=payload.data;MONITOR=payload.monitor;lastSuccessMonitor=MONITOR;
    if(payload.researchHistory?.version===researchVersion)researchExtension=payload.researchHistory;
    customExtension=payload.customHistory??customExtension;
    latestVix=payload.vixTermRelease??latestVix;
    UPSTREAM=payload.upstream??UPSTREAM;
    $('#loading-error').hidden=true;
    try{localStorage.setItem('dual-model-last-verified',JSON.stringify({schema:1,data:DATA,monitor:MONITOR,researchHistory:researchExtension}));}catch{}
    init();
  } catch(error) {
    MONITOR={...(lastSuccessMonitor||MONITOR||{}),status:'error',checkedAt:new Date().toISOString(),warnings:[`本次仓库检查失败（${error.name==='AbortError'?'请求超时':error.message}）。保留最近完整结果；持仓日期不会前移。`]};
    renderMonitor();
  } finally {clearTimeout(timeout);refreshing=false;renderMonitor();}
}
async function bootstrap() {
  try {
    try{RUNTIME=await fetch('./runtime-config.json').then(r=>r.json());}catch{}
    const response=await fetch('./data.json?v=20261111',{cache:'no-store'});if(!response.ok)throw new Error('研究数据读取失败');
    const base=await response.json();DATA=base;researchVersion=base.meta.researchVersion??null;
    try{const saved=JSON.parse(localStorage.getItem('dual-model-last-verified'));if(saved?.schema===1 && saved.data?.meta?.signalDate>=base.meta.signalDate&&(!researchVersion||saved.data.meta.researchVersion===researchVersion)){DATA=saved.data;researchExtension=saved.researchHistory??null;lastSuccessMonitor=saved.monitor;MONITOR={...saved.monitor,status:'loading',warnings:['正在重新校验仓库，暂时显示此设备上次保存的结果。']};}}catch{}
    init();await refreshLive();
  }catch(error){
    const notice=$('#loading-error');
    notice.textContent=`数据载入失败（${error.message}）。请刷新页面。`;
    notice.hidden=false;
  }
}
bootstrap();
setInterval(()=>{if(!document.hidden)refreshLive();},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshLive();});
