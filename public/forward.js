(function(){
  'use strict';
  const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const colors=['#27755d','#b07a34','#a74b53','#497ea8','#8c6eaa','#4f8d8a','#202e39'];
  const title=s=>s.id.startsWith('fitted-')?'拟合·'+({conservative:'稳健',balanced:'均衡',aggressive:'进取'}[s.id.split('-')[1]]||s.name):s.name;
  const selected=new Set(),known=new Set();let data=null,index=0,focus=null;
  const svg=$('#forward-chart');
  const weightText=w=>Object.entries(w||{}).filter(([,v])=>Math.abs(v)>1e-8).map(([k,v])=>`${k==='BIL'&&v<0?'融资负债':k} ${(Math.abs(v)*100).toFixed(1)}%`).join(' / ')||'—';
  // 上次调仓（或基准日）起第一个可比较的目标，作为调仓原因的比较对象。
  function refBefore(ps,i,isCustom){
    if(i<=0)return null;
    let j=i-1;while(j>0&&!ps[j].rebalanced)j--;
    for(let k=j;k<i;k++)if(PositionExplain.comparable(ps[k],isCustom))return {point:ps[k]};
    return j>=0?{point:ps[j]}:null;
  }
  function points(s){return data.validation?.strategies[s.id]??(s.points.length?s.points:[s.latest]);}
  function draw(){
    if(!data)return;
    const strategies=data.strategies,series=strategies.filter(s=>selected.has(s.id));
    const dates=[...new Set(strategies.flatMap(s=>points(s).map(p=>p.date)))].sort();
    index=Math.max(0,Math.min(dates.length-1,index));
    const values=series.flatMap(s=>points(s).map(p=>p.nav));let lo=Math.min(.99,...values),hi=Math.max(1.01,...values),pad=(hi-lo)*.12;lo-=pad;hi+=pad;
    const X=d=>dates.length===1?530:70+dates.indexOf(d)/(dates.length-1)*870,Y=v=>275-(v-lo)/(hi-lo)*235;
    let html='';for(let k=0;k<=4;k++){const v=lo+(hi-lo)*k/4,y=Y(v);html+=`<line x1="70" y1="${y}" x2="940" y2="${y}" stroke="#e5e9e6"/><text x="57" y="${y+4}" text-anchor="end" fill="#76827d" font-size="12">${v.toFixed(3)}</text>`;}
    for(const s of series){
      const color=colors[strategies.indexOf(s)],ps=points(s);
      const lastReplay=ps.findLastIndex(p=>p.replayed);
      const segments=lastReplay<0?[[ps,false]]:[[ps.slice(0,lastReplay+1),true],[ps.slice(lastReplay),false]];
      for(const [segment,replayed] of segments){
        if(segment.length<2)continue;
        const path=segment.map((p,i)=>(i?'L':'M')+X(p.date)+','+Y(p.nav)).join(' ');
        html+=`<path d="${path}" fill="none" stroke="${color}" stroke-width="${s.id===focus?3:1.8}"${replayed?' stroke-dasharray="5 4"':''}/>`;
      }
      html+=ps.map(p=>`<circle cx="${X(p.date)}" cy="${Y(p.nav)}" r="${ps.length===1?5:2}" fill="${color}"/>`).join('');
      // 仓位变动点：收盘实际调仓的日期画空心菱形，所选策略画得更大。
      const size=s.id===focus?5.5:3.6;
      html+=ps.map((p,i)=>i>0&&p.rebalanced?`<path class="forward-trade${s.id===focus?' focus':''}" d="M${X(p.date)},${Y(p.nav)-size} l${size},${size} l-${size},${size} l-${size},-${size} z" fill="#fff" stroke="${color}" stroke-width="${s.id===focus?2:1.4}"><title>${esc(title(s))} ${p.date} 调仓：${esc(weightText(ps[i-1].weights))} → ${esc(weightText(p.weights))}</title></path>`:'').join('');
    }
    html+=`<line x1="${X(dates[index])}" x2="${X(dates[index])}" y1="32" y2="282" stroke="#89968f" stroke-dasharray="4 5"/><text x="70" y="310" fill="#76827d" font-size="12">${dates[0]}</text><text x="940" y="310" text-anchor="end" fill="#76827d" font-size="12">${dates.at(-1)}</text>`;
    svg.innerHTML=html;svg.setAttribute('aria-label',`从${dates[0]}开始的策略净值。当前查看${dates[index]}；方向键选择交易日。`);
    const strategy=strategies.find(s=>s.id===focus)||strategies[0],point=points(strategy).find(p=>p.date===dates[index]);
    const ps=points(strategy),pi=point?ps.indexOf(point):-1;
    $('#forward-detail').innerHTML=point?`<div class="forward-detail-heading"><strong>${esc(title(strategy))} · ${esc(point.date)}</strong><span>净值 ${point.nav.toFixed(6)}</span></div>`+
      PositionExplain.render(point,pi>0?ps[pi-1]:null,{isCustom:strategy.id.startsWith('custom-'),config:strategy.configSnapshot,band:strategy.configSnapshot?.band??0.05,lastTrade:refBefore(ps,pi,strategy.id.startsWith('custom-')),lastTradePoint:(()=>{for(let j=pi-1;j>0;j--)if(ps[j].rebalanced)return ps[j];return null;})()}):'<p>该策略在此日尚无记录。</p>';
    $('#forward-date').textContent=dates[index];
    const opts={isCustom:strategy.id.startsWith('custom-'),band:strategy.configSnapshot?.band??0.05};
    const trades=points(strategy).map((p,i,ps)=>{if(i===0||!p.rebalanced)return null;const pre=PositionExplain.preTrade(p,ps[i-1]);const row={p,prev:pre?{weights:pre.weights}:ps[i-1],why:PositionExplain.shortReason(p,refBefore(ps,i,opts.isCustom),{...opts,previous:ps[i-1]})};return row;}).filter(Boolean);
    const host=$('#forward-trades');
    if(host)host.innerHTML=`<p class="forward-meta"><b>${esc(title(strategy))}</b> 自 ${esc(points(strategy)[0]?.date??'')} 起 ${trades.length} 次仓位变动（图中 ◇ 标记）。</p>`+(trades.length?`<div class="table-scroll"><table><thead><tr><th>成交日</th><th>信号日</th><th>调仓前（估算）</th><th>调仓后</th><th>变动原因</th></tr></thead><tbody>${trades.reverse().map(({p,prev,why})=>`<tr><td>${esc(p.date)}</td><td>${esc(p.signalDate||'—')}</td><td>${esc(weightText(prev.weights))}</td><td><strong>${esc(weightText(p.weights))}</strong></td><td>${esc(why||p.state||'')}</td></tr>`).join('')}</tbody></table></div>`:'');
  }
  function registrationPanel(){
    const current=data.strategies.find(s=>s.configSnapshot&&s.id.startsWith('custom-')),archives=data.archivedStrategies||[],host=$('#forward-registration');
    if(!current){host.hidden=true;return;}host.hidden=false;
    const c=current.configSnapshot,blue=c.rules.find(r=>r.id==='blue'),yellow=c.rules.find(r=>r.id==='yellow');
    const labels=Object.fromEntries(CustomBacktest.RULES.map(r=>[r.id,r.label]));
    const pct=x=>(x*100).toFixed(2).replace(/\.?0+$/,'')+'%',weights=w=>Object.entries(w||{}).filter(([,v])=>Math.abs(v)>1e-8).map(([k,v])=>esc(k==='BIL'&&v<0?'融资负债':k)+' '+pct(Math.abs(v))).join(' / ');
    const local=d=>d?new Date(d).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'初始登记';
    const replay=current.replay;
    const timing=replay?`历史回放 ${esc(replay.start)} 至 ${esc(replay.through)}，按当前登记参数及原信号可用时间重算。跟踪从 ${esc(current.startDate)} 起接续该净值。`:`起点交易日 ${esc(current.startDate)}，首个可执行收盘以1为基准。`;
    const method=CustomBacktest.MOMENTUM_METHODS[c.momentum?.method??CustomBacktest.DEFAULT_MOMENTUM_METHOD]?.label;
    host.innerHTML=`<details><summary><strong>${esc(current.name)}</strong> · 登记参数与版本记录</summary><p class="forward-meta">登记时间 ${esc(local(current.registeredAt))}（北京时间）。${timing} 参数版本 ${esc(current.configVersion.slice(0,12))}。</p><button type="button" class="text-link" data-forward-backtest>查看 ${esc(current.name)} 历史回测 ↗</button><div class="forward-config-grid"><span>常态底层 <b>${esc(c.asset==='momentum'?'动量 QQQ / SOXX · '+method:c.asset)}</b></span><span>常态敞口 <b>${esc(c.baseExposure)}倍</b></span><span>再平衡带 <b>${pct(c.band).replace('%','')}个百分点</b></span><span>融资年利率 <b>5%</b></span><span>原成本倍数 <b>${esc(c.costMultiplier)}</b></span><span>熊市闸门 <b>${c.bearGateEnabled?((c.bearGateMethod??'ma200')==='ensemble'?'四类投票（E2）':'开启（200日线且均线下行）'):'关闭'}</b></span><span>CCC 压力位蓝点限制 <b>${c.cccStressBlueLimitEnabled?'开启':'关闭'}</b></span><span>高于200日线需BB确认 <b>${c.cccAboveBbConfirmEnabled?'开启':'关闭'}</b></span><span>BB回落且纳指高于10日线解除压力位限制 <b>${c.cccStressBbReleaseEnabled?(c.cccStressBlueLimitEnabled?'开启':'已选，压力位限制关闭'):'关闭'}</b></span>${c.gfsiAboveCapEnabled?'<span>GFSI限高 <b>开启</b></span>':''}<span>历史合成序列 <b>${c.allowSynthetic?'允许':'关闭'}</b></span></div><p class="forward-meta">蓝点标的 ${esc(blue.asset==='inherit'?'跟随常态':blue.asset==='momentum'?'动量 QQQ / SOXX':blue.asset)} · 目标上限 ${esc(blue.value)}倍 · 分${esc(blue.steps)}次 · ${blue.exitOnWarning?esc(CustomBacktest.WARNING_EXIT_LABEL):esc(blue.days)+'交易日窗口'} · 敞口比较${blue.onlyIfNotLower?(c.blueCappedCompareEnabled&&c.cccStressBlueLimitEnabled?'开启（封顶后）':'开启'):'关闭'}。黄点解锁：${[yellow.unlock.tdcEnabled?'TDC＜'+yellow.unlock.tdcThreshold:'',yellow.unlock.priceEnabled?'QQQ距52周高点不超过'+yellow.unlock.repairPct+'%':'',yellow.unlock.blueEnabled?'实心蓝点永久解锁':''].filter(Boolean).map(esc).join(' / ')}。</p><div class="table-scroll"><table><thead><tr><th>信号</th><th>操作</th><th>敞口 / 乘数</th><th>有效期</th><th>优先级</th></tr></thead><tbody>${c.rules.map(r=>`<tr><td>${esc(labels[r.id]||r.id)}</td><td>${esc(CustomBacktest.actionLabel(r.id,r.action))}${r.stackWithCredit?' · 与信用状态累乘':''}</td><td>${['flat','ignore'].includes(r.action)?'—':esc(r.value)}</td><td>${r.id==='yellow'?'条件解锁':['ccc_stress','ccc_above'].includes(r.id)?'条件保持':r.exitOnWarning?esc(CustomBacktest.WARNING_EXIT_LABEL):esc(r.days)+'交易日'}</td><td>${esc(r.priority)}</td></tr>`).join('')}</tbody></table></div><p class="forward-meta">来源 ${esc(current.sourceSettingsFile||'仓库登记配置')}。${current.pending?'下一目标：'+weights(current.pending.weights)+'；信号日 '+esc(current.pending.signalDate)+'，实际登记目标时间 '+esc(local(current.pending.observedAt))+'。':''} <a href="https://github.com/chaodu211-cell/strategy-/blob/main/tracking/config.json" target="_blank" rel="noopener">查看完整登记配置 ↗</a></p>${archives.length?`<details class="forward-archive"><summary>已归档的自定义版本（${archives.length}）</summary>${archives.map(s=>`<p class="forward-meta"><b>${esc(s.name)}</b> · ${s.points.length}个已记录收盘 · 归档 ${esc(local(s.archivedAt))}（北京时间）。旧记录保留原参数与原净值。</p><div class="table-scroll"><table><thead><tr><th>估值日</th><th>净值</th><th>持仓</th><th>状态</th></tr></thead><tbody>${s.points.map(p=>`<tr><td>${esc(p.date)}</td><td>${p.nav.toFixed(6)}</td><td>${weights(p.weights)}</td><td>${esc(p.state)}</td></tr>`).join('')}</tbody></table></div>`).join('')}<p class="forward-meta"><a href="./forward.json" target="_blank" rel="noopener">查看完整账本与历史依据 ↗</a></p></details>`:''}</details>`;
    host.querySelector('[data-forward-backtest]').addEventListener('click',()=>{
      $('#custom-form').dispatchEvent(new CustomEvent('registered-backtest',{detail:c}));
    });
  }
  function render(payload){
    data=payload;const status=data.status||{},okay=status.status==='ok';
    const current=data.strategies.find(s=>s.configSnapshot&&s.id.startsWith('custom-'));
    document.dispatchEvent(new CustomEvent('registered-strategy',{detail:current}));
    document.dispatchEvent(new CustomEvent('forward-ledger',{detail:Object.fromEntries(data.strategies.filter(s=>s.points?.length&&!s.archivedAt).map(s=>[s.id,{point:s.points.at(-1),band:s.configSnapshot?.band??0.05}]))}));
    $('#forward-status').textContent=status.message||'等待首次更新';$('#forward-status').className='tag '+(okay?'green':'amber');
    const latest=data.validation;
    $('#forward-updated').textContent=latest?`基准 ${latest.baseEnd} · 行情截至 ${latest.marketThrough} · 原策略信号截至 ${latest.signalThrough} · ${current?.name??'登记策略'}信号截至 ${latest.customSignalThrough}`
      :`样本外回测等待续算 · 已观测账本起点 ${data.startDate}`;
    $('#forward-warning').textContent=(status.warnings||[]).join(' ');$('#forward-warning').hidden=!(status.warnings||[]).length;
    for(const s of data.strategies){if(!known.has(s.id))selected.add(s.id);known.add(s.id);}
    if(!data.strategies.some(s=>s.id===focus))focus=data.strategies.find(s=>s.id.startsWith('custom-'))?.id||data.strategies[0].id;
    registrationPanel();
    $('#forward-legend').innerHTML=data.strategies.map((s,i)=>`<label><input type="checkbox" value="${esc(s.id)}" ${selected.has(s.id)?'checked':''}><i style="background:${colors[i]}"></i>${esc(title(s))}</label>`).join('');
    $('#forward-legend').querySelectorAll('input').forEach(el=>el.addEventListener('change',()=>{if(el.checked)selected.add(el.value);else selected.delete(el.value);draw();}));
    $('#forward-strategy').innerHTML=data.strategies.map(s=>`<option value="${esc(s.id)}">${esc(title(s))}</option>`).join('');$('#forward-strategy').value=focus;
    $('#forward-table').innerHTML=data.strategies.map(s=>{const p=points(s).at(-1);return`<tr><td>${esc(title(s))}</td><td><strong>${p.nav.toFixed(6)}</strong></td><td>${!latest&&s.baselinePending?'等待首个完整收盘':esc(p.date)}</td><td>${Object.entries(p.weights||{}).filter(([,w])=>Math.abs(w)>1e-8).map(([k,v])=>`${esc(k==='BIL'&&v<0?'融资负债':k)} ${(Math.abs(v)*100).toFixed(1)}%`).join(' / ')}</td><td>${esc(s.pending?.signalDate||'尚无完整目标')}</td></tr>`;}).join('');
    index=new Set(data.strategies.flatMap(s=>points(s).map(p=>p.date))).size-1;draw();
  }
  async function refresh(){
    try{const cfg=await fetch('./runtime-config.json').then(r=>r.json());const response=await fetch(cfg.forwardURL||'./forward.json',{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);const value=await response.json();if(value.schemaVersion!==1||!value.strategies?.length)throw new Error('账本格式无效');render(value);}
    catch(error){try{if(!data){const fallback=await fetch('./forward.json').then(r=>r.json());render(fallback);}}catch{}$('#forward-warning').hidden=false;$('#forward-warning').textContent='暂未读到 GitHub 最新账本（'+error.message+'），显示本次部署保存的状态。';}
  }
  svg.addEventListener('pointermove',e=>{if(!data)return;const r=svg.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*1000;const n=new Set(data.strategies.flatMap(s=>points(s).map(p=>p.date))).size;index=Math.round(Math.max(0,Math.min(1,(x-70)/870))*(n-1));draw();});
  svg.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();index=e.key==='Home'?0:e.key==='End'?1e9:index+(e.key==='ArrowRight'?1:-1);draw();});
  $('#forward-strategy').addEventListener('change',e=>{focus=e.target.value;draw();});$('#forward-refresh').addEventListener('click',refresh);
  refresh();setInterval(()=>{if(!document.hidden)refresh();},300000);
})();
