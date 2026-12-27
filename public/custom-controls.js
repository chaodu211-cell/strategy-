(function(root){
  'use strict';
  const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const STORAGE='dual-model-custom-v1';
  function attach(onResult,getLatest=()=>({})){
    const C=root.CustomBacktest,form=$('#custom-form'),status=$('#custom-status');
    const asset=form.elements.namedItem('asset'),method=form.elements.namedItem('momentumMethod');
    const methodField=$('#momentum-method-field'),assetLabel=asset.closest('label');
    method.innerHTML=Object.entries(C.MOMENTUM_METHODS).map(([id,option])=>`<option value="${id}">${esc(option.label)}</option>`).join('');
    let data,loading,ratesLoading,customRun,registered=null,busy=false;const registeredRuns=new Map();
    const initial=C.defaults(),triangleDefault=initial.rules.find(r=>r.id==='triangle');
    let draft=initial,migratedYellow=false,migratedTools=false,migratedBlueComparison=false,migratedBlueUnlock=false,migratedCreditStack=false,migratedBearGate=false,migratedMomentum=false;
    try{const saved=JSON.parse(localStorage.getItem(STORAGE));if(saved){
      if(Array.isArray(saved.rules)&&!saved.rules.some(r=>r?.id===triangleDefault.id))saved.rules.push(triangleDefault);
      draft=C.validate({...saved,start:initial.start,end:initial.end});migratedMomentum=C.usesMomentum(draft)&&!saved.momentum?.longBond;migratedBearGate=Object.hasOwn(saved,'bear200Enabled');migratedCreditStack=saved.rules?.find(r=>r.id==='ccc_top')?.stackWithCredit===undefined;migratedYellow=!saved.rules?.find(r=>r.id==='yellow')?.unlock;migratedTools=Object.hasOwn(saved,'toolMode');migratedBlueComparison=saved.rules?.find(r=>r.id==='blue')?.onlyIfNotLower===undefined;migratedBlueUnlock=saved.rules?.find(r=>r.id==='yellow')?.unlock?.blueEnabled===undefined;}}catch{}
    const bottomRules=C.RULES.filter(r=>C.isBottomRule(r.id));
    const displayRules=C.RULES.filter(r=>!C.isBottomRule(r.id)).flatMap(r=>r.id==='blue'?[r,...bottomRules]:[r]);
    function durationCell(r){
      if(r.conditional)return '<span class="custom-state-duration">条件解锁</span>';
      if(r.state)return '<span class="custom-state-duration">条件保持时</span>';
      const days=`<label class="${C.isBottomRule(r.id)?'custom-window-label':'sr-only'}" for="rule-${r.id}-days" data-days-label>${r.label}持续交易日</label><input id="rule-${r.id}-days" data-rule-field="days" type="number" min="1" max="252" step="1" required>`;
      if(!r.canExitOnWarning)return days;
      return `<div class="custom-duration"><label class="sr-only" for="rule-${r.id}-duration">${r.label}退出方式</label><select id="rule-${r.id}-duration" data-rule-field="duration" aria-describedby="warning-exit-help"><option value="fixed">固定交易日</option><option value="warning">${esc(C.WARNING_EXIT_LABEL)}</option></select><div data-days-group>${days}</div></div>`;
    }
    $('#custom-rule-rows').innerHTML=displayRules.map(r=>`<tr data-custom-rule="${r.id}"><th scope="row"${r.id==='triangle'?' title="VIX 倒挂解除。以常态底层为标的，首次生效时一次性建立 n 倍敞口的抄底仓位，熊市闸门跳过该仓位。"':r.id==='gfsi'?' title="GFSI 仓库发布的底，响应方式与 vix反转相同。再报底不单独开仓，只让持续交易日从当天重新起算。"':r.id==='gfsi_top'?' title="GFSI 仓库发布的顶：高位宽度背离，或高位利率急升。每个亮灯日都重新起算持续交易日。"':r.id==='breadth'?' title="最优拟合的宽度背离：纳指收盘在一年高点 2% 以内、宽度背离分 ≥ 80 连续 3 日。每个亮灯日都重新起算持续交易日。2026-12-18 加入，历史为回算。"':r.id==='rev_accel'?' title="盈利修正周报：13 周纯修正与 8 周二阶导都大于 0 时亮，周报日之后第一个交易日起生效。熊市闸门照常缩减，亮灯和熄灯都一次性调到目标。2013-07 起有数据，2026-12-26 加入，历史为回算。"':r.id==='season'?' title="盈利修正仓库的财报季灯，按月亮灭：看最近四个财报月（1、4、7、10 月）标普涨了多少，财报月反着看、其他月顺着看。灯灭而当天按其他规则已经空仓时，把空仓换成做空纳指；有仓位的日子不动，所以没有优先级。2026-12-26 加入，历史为回算。"':r.id==='season_hurt'?' title="和财报季灯看同一盏灯，但只在市场受伤时做空：灯灭，而且当天的空仓不是红点清出来的（来自黄点、GFSI 顶、熊市闸门等），把空仓换成做空纳指。红点是高位过热，红点清的仓不动。和财报季灯一起启用时，这些日子用这条的倍数。2026-12-27 加入，历史为回算。"':''}><span class="custom-rule-group">${r.group}</span>${esc(r.label)}</th><td><label class="sr-only" for="rule-${r.id}-action">${r.label}操作</label><select id="rule-${r.id}-action" data-rule-field="action">${C.actionsFor(r.id).map(key=>`<option value="${key}">${esc(C.actionLabel(r.id,key))}</option>`).join('')}</select></td><td><label class="sr-only" for="rule-${r.id}-value">${r.label}敞口或乘数</label><div class="custom-number"><input id="rule-${r.id}-value" data-rule-field="value" type="number" min="0" max="3" step="0.05" required><span data-rule-unit></span></div></td><td>${durationCell(r)}</td><td><label class="sr-only" for="rule-${r.id}-priority">${r.label}优先级</label><input id="rule-${r.id}-priority" data-rule-field="priority" type="number" min="1" max="99" step="1" required></td></tr>${r.id==='ccc_top'?'<tr class="ccc-stack-options" id="ccc-stack-options"><td colspan="5"><label class="ccc-stack-toggle"><input id="ccc-top-stack" type="checkbox">见顶预警与信用压力或高于200日线累乘（默认）</label><p id="ccc-stack-preview"></p><p>仅当双方操作均为“常态敞口 × 乘数”且同时生效时累乘；信用压力与高于200日线先按优先级选一条，同级选表中靠前者，不进行三项累乘。组合以两条中较高的优先级与其他规则比较，仍可能被红点、黄点或蓝点等更高优先级规则覆盖。关闭后恢复单条优先级规则。</p></td></tr>':''}${r.id==='yellow'?'<tr class="yellow-unlock-options" id="yellow-unlock-options"><td colspan="5"><div class="yellow-unlock-settings"><div><label class="yellow-toggle"><input id="yellow-tdc-enabled" type="checkbox">TDC 回落时解除</label><label for="yellow-tdc-threshold">TDC 严格低于<input id="yellow-tdc-threshold" type="number" min="0" max="100" step="0.1" required></label></div><div><label class="yellow-toggle"><input id="yellow-price-enabled" type="checkbox">QQQ 价格修复时解除</label><label for="yellow-repair-pct">距52周高点不超过<span class="custom-number"><input id="yellow-repair-pct" type="number" min="0" max="100" step="0.1" required><span>%</span></span></label></div><div class="yellow-blue-option"><label class="yellow-toggle"><input id="yellow-blue-enabled" type="checkbox">实心蓝点永久解锁（默认）</label><p>实心蓝点出现即解除本次黄点锁定；蓝点窗口结束也不重新锁仓，直到新黄点再次触发。</p></div></div><p class="yellow-unlock-note">任一已启用条件满足即解除，至少启用一项。黄点当日先锁定，从下一信号日起检查；不按持续天数结束。价格修复使用QQQ复权收盘价与最近252个交易日最高收盘价比较，至少60个有效交易日。缺失读数不视为达标。</p><p class="yellow-unlock-note">解除后按其他有效规则或常态配置，次一交易日收盘成交。勾选蓝点永久解锁后，解锁先于持仓规则与敞口比较，与蓝点操作是否启用、是否成交无关；空心蓝点不计。黄蓝同日先锁定；解除后，只有新黄点才会再次锁定。</p></td></tr>':''}${r.id==='blue'?'<tr class="blue-comparison-options" id="blue-comparison-options"><td colspan="5"><label class="blue-comparison-toggle"><input id="blue-only-if-not-lower" type="checkbox">仅当抄底敞口不小于当日常态/锁仓敞口时执行（默认）</label><p>先排除实心蓝点，按当天其余有效规则计算常态/锁仓目标，再与抄底目标比较；相等也满足。未达标则沿用当天配置，达标后仍按优先级执行。开启「CCC压力位蓝点限制」时，双方都先按当日压力位上限 / GFSI限高（含解除）封顶再比较，避免让位给随后被封到更低的 4 倍抄底。比较带方向的目标底层敞口（空头为负），不是ETF资金权重或漂移后的实际持仓。黄点是否永久解除取决于“实心蓝点永久解锁”开关，与是否实际采用抄底配置分开判断。</p></td></tr>':''}${r.id==='blue'?'<tr class="blue-ladder-options" id="blue-ladder-options" hidden><td colspan="5"><div class="blue-ladder-settings"><label for="rule-blue-asset" class="blue-asset-label">分批买入标的<select id="rule-blue-asset"><option value="inherit">跟随常态（原设置）</option><option value="momentum">动量 · QQQ / SOXX</option><option value="QQQ">QQQ · 纳指100</option><option value="SOXX">SOXX · 半导体</option></select></label><label for="rule-blue-steps">分批数 n<input id="rule-blue-steps" type="number" min="1" max="252" step="1" required></label><div><strong id="blue-ladder-asset-title">分批买入独立标的 · 滚动40个交易日</strong><p id="blue-ladder-preview"></p><p id="blue-ladder-duration-note"></p><p>每个实心蓝点日增加一份 x/n，最多 x 倍。仍按优先级、可交易工具及再平衡带执行。融资年利率固定5%。</p></div></div></td></tr>':''}`).join('');
    function syncRows(){
      $('#revision-zero-gate-release-enabled').disabled=!$('#bear-gate-enabled').checked;
      $('#ccc-stress-bb-release-enabled').disabled=!$('#ccc-stress-blue-limit-enabled').checked;
      $('#gfsi-above-cap-enabled').disabled=!$('#ccc-stress-blue-limit-enabled').checked;
      const monitorAsset=asset.value;
      $('#ccc-blue-limit-monitor').textContent=`当前监测：${monitorAsset==='momentum'?'动量选中的 QQQ / SOXX（每个信号日随常态选品结果变化）':monitorAsset}，由常态底层设置决定 · 10日年化实现波动率。`;
      const blueAsset=$('#rule-blue-asset');
      const blueMomentum=$('#rule-blue-action').value==='blue_ladder'&&blueAsset.value==='momentum';
      const momentum=monitorAsset==='momentum'||blueMomentum;
      const anchor=blueMomentum&&monitorAsset!=='momentum'?blueAsset.closest('label'):assetLabel;
      if(anchor.nextElementSibling!==methodField)anchor.after(methodField);
      methodField.hidden=method.disabled=!momentum;
      $('#momentum-options').hidden=!momentum;
      const layers=C.MOMENTUM_METHODS[method.value];
      $('#momentum-weakness').hidden=!layers.weakness;
      $('#momentum-bond').hidden=!layers.longBond;
      $('#momentum-bond-release').hidden=method.value!=='combined';
      form.querySelectorAll('[data-custom-rule]').forEach(row=>{
        const action=row.querySelector('[data-rule-field="action"]').value,ladder=action==='blue_ladder',disabled=['ignore','flat'].includes(action);
        const amount=row.querySelector('[data-rule-field="value"]');amount.disabled=disabled;
        if(ladder)amount.removeAttribute('max');
        else amount.max=String(C.ruleValueMax(row.dataset.customRule,action));
        amount.step=ladder?'any':'0.05';
        row.querySelector('[data-rule-unit]').textContent=disabled?'—':action==='scale'&&!C.isBottomRule(row.dataset.customRule)?'乘数':ladder?'x 倍':'倍';
        row.querySelector('[data-rule-field="priority"]').disabled=action==='ignore'||C.isFlatOnly(row.dataset.customRule);
        const days=row.querySelector('[data-rule-field="days"]'),duration=row.querySelector('[data-rule-field="duration"]');
        const exitOnWarning=duration?.value==='warning';
        if(duration)duration.disabled=action==='ignore';
        if(days){
          if(ladder)days.value=40;
          const hideDays=row.dataset.customRule==='blue'&&exitOnWarning;
          const group=row.querySelector('[data-days-group]');
          if(group)group.hidden=hideDays;
          days.disabled=action==='ignore'||ladder||hideDays;
          if(C.isBottomRule(row.dataset.customRule)){
            const label=row.querySelector('[data-days-label]');
            label.textContent=exitOnWarning?'入场窗口（交易日）':`${C.RULES.find(r=>r.id===row.dataset.customRule).label}持续交易日`;
            label.classList.toggle('sr-only',!exitOnWarning);
          }
        }
        if(row.dataset.customRule==='blue'){
          const compare=['blue_ladder','long','scale'].includes(action);$('#blue-comparison-options').hidden=!compare;$('#blue-only-if-not-lower').disabled=!compare;
          $('#blue-ladder-options').hidden=!ladder;$('#rule-blue-steps').disabled=!ladder;$('#rule-blue-asset').disabled=!ladder;
          row.querySelector('label[for="rule-blue-value"]').textContent=ladder?'实心蓝点目标上限 x（倍）':'实心蓝点敞口或乘数';
          const x=row.querySelector('[data-rule-field="value"]').value,n=$('#rule-blue-steps').value,mode=$('#rule-blue-asset').value,chosen=mode==='inherit'?form.elements.namedItem('asset').value:mode,asset=chosen==='momentum'?'动量选中的 QQQ / SOXX':chosen;
          $('#blue-ladder-asset-title').textContent=`买入 ${asset}${mode==='inherit'?'（跟随常态）':'（蓝点独立设置）'} · ${exitOnWarning?C.WARNING_EXIT_LABEL:'滚动40个交易日'}`;
          $('#blue-ladder-preview').textContent=`目标 ${asset} 敞口 = ${x||'x'} × min(1, ${exitOnWarning?'上次预警后的':'最近40日的'}实心蓝点天数 ÷ ${n||'n'}) 倍。`;
          $('#blue-ladder-duration-note').textContent=exitOnWarning?'从最近一次预警后累计实心蓝点。再次预警时退出，累计次数清零。':'旧蓝点移出窗口后目标可能回落。窗口结束后回到其他有效规则或常态。';
        }
        if(row.dataset.customRule==='ccc_top'){
          $('#ccc-top-stack').disabled=action!=='scale';
          const val=id=>Number($('#rule-'+id+'-value').value),base=Number(form.elements.namedItem('baseExposure').value),top=val('ccc_top');
          $('#ccc-stack-preview').textContent=action!=='scale'?'见顶预警改为“常态敞口 × 乘数”时可启用累乘。':!$('#ccc-top-stack').checked?'累乘已关闭：同时出现的规则只按优先级选择一条。':`两条均为乘数操作且同时生效时：与信用压力组合 ${base} × ${top} × ${val('ccc_stress')} = ${Number((base*top*val('ccc_stress')).toFixed(6))} 倍；与高于200日线组合 ${base} × ${top} × ${val('ccc_above')} = ${Number((base*top*val('ccc_above')).toFixed(6))} 倍底层敞口。`;
        }
        if(row.dataset.customRule==='yellow'){
          const ignored=action==='ignore';$('#yellow-unlock-options').hidden=ignored;
          $('#yellow-tdc-enabled').disabled=ignored;$('#yellow-price-enabled').disabled=ignored;$('#yellow-blue-enabled').disabled=ignored;
          $('#yellow-tdc-threshold').disabled=ignored||!$('#yellow-tdc-enabled').checked;
          $('#yellow-repair-pct').disabled=ignored||!$('#yellow-price-enabled').checked;
        }
        row.classList.toggle('rule-ignored',action==='ignore');
      });
    }
    function write(c){
      for(const key of ['name','asset','baseExposure','band','costMultiplier']){
        const input=form.elements.namedItem(key);input.value=key==='band'?c[key]*100:c[key];
      }
      form.elements.namedItem('allowSynthetic').checked=c.allowSynthetic;
      method.value=c.momentum?.method??C.DEFAULT_MOMENTUM_METHOD;
      $('#momentum-lookback-vote').checked=c.momentum?.lookbackVote===true;
      $('#bear-gate-enabled').checked=c.bearGateEnabled===true;
      $('#bear-gate-method').value=c.bearGateMethod??'ma200';
      $('#revision-zero-gate-release-enabled').checked=c.revisionZeroGateReleaseEnabled===true;
      $('#drawdown-gate-enabled').checked=c.drawdownGateEnabled===true;
      $('#ccc-stress-blue-limit-enabled').checked=c.cccStressBlueLimitEnabled===true;
      $('#ccc-above-bb-confirm-enabled').checked=c.cccAboveBbConfirmEnabled===true;
      $('#ccc-stress-bb-release-enabled').checked=c.cccStressBbReleaseEnabled===true;
      $('#gfsi-above-cap-enabled').checked=c.gfsiAboveCapEnabled===true;
      for(const r of c.rules){
        const row=form.querySelector(`[data-custom-rule="${r.id}"]`);
        for(const key of ['action','value','days','priority']){
          const input=row.querySelector(`[data-rule-field="${key}"]`);if(input)input.value=r[key];
        }
        const duration=row.querySelector('[data-rule-field="duration"]');
        if(duration)duration.value=r.exitOnWarning?'warning':'fixed';
      }
      $('#ccc-top-stack').checked=c.rules.find(r=>r.id==='ccc_top').stackWithCredit!==false;
      $('#rule-blue-steps').value=c.rules.find(r=>r.id==='blue').steps??10;
      $('#rule-blue-asset').value=c.rules.find(r=>r.id==='blue').asset??'inherit';
      $('#blue-only-if-not-lower').checked=c.rules.find(r=>r.id==='blue').onlyIfNotLower!==false;
      const unlock=c.rules.find(r=>r.id==='yellow').unlock;
      $('#yellow-tdc-enabled').checked=unlock.tdcEnabled;$('#yellow-tdc-threshold').value=unlock.tdcThreshold;
      $('#yellow-blue-enabled').checked=unlock.blueEnabled;$('#yellow-price-enabled').checked=unlock.priceEnabled;$('#yellow-repair-pct').value=unlock.repairPct;
      syncRows();
    }
    function read(){
      const v=key=>form.elements.namedItem(key).value;
      const rules=C.RULES.map(r=>{
        const row=form.querySelector(`[data-custom-rule="${r.id}"]`),val=k=>row.querySelector(`[data-rule-field="${k}"]`)?.value;
        const exitOnWarning=val('duration')==='warning';
        let days=r.state?1:Number(val('days'));
        if(r.id==='blue'&&exitOnWarning&&!(Number.isInteger(days)&&days>=1&&days<=252))days=r.days;
        const rule={id:r.id,action:val('action'),value:Number(val('value')),priority:Number(val('priority'))};
        if(r.conditional){
          rule.unlock={tdcEnabled:$('#yellow-tdc-enabled').checked,tdcThreshold:Number($('#yellow-tdc-threshold').value),
            priceEnabled:$('#yellow-price-enabled').checked,repairPct:Number($('#yellow-repair-pct').value),blueEnabled:$('#yellow-blue-enabled').checked};
        }else rule.days=days;
        if(exitOnWarning)rule.exitOnWarning=true;
        if(r.id==='ccc_top')rule.stackWithCredit=$('#ccc-top-stack').checked;
        if(r.id==='blue')Object.assign(rule,{asset:$('#rule-blue-asset').value,steps:Number($('#rule-blue-steps').value),
          onlyIfNotLower:$('#blue-only-if-not-lower').checked});
        return rule;
      });
      return{schemaVersion:1,name:v('name'),asset:v('asset'),momentum:{method:method.value,...($('#momentum-lookback-vote').checked?{lookbackVote:true}:{})},
        bearGateEnabled:$('#bear-gate-enabled').checked,bearGateMethod:$('#bear-gate-method').value,
        revisionZeroGateReleaseEnabled:$('#revision-zero-gate-release-enabled').checked,
        drawdownGateEnabled:$('#drawdown-gate-enabled').checked,cccStressBlueLimitEnabled:$('#ccc-stress-blue-limit-enabled').checked,
        cccAboveBbConfirmEnabled:$('#ccc-above-bb-confirm-enabled').checked,cccStressBbReleaseEnabled:$('#ccc-stress-bb-release-enabled').checked,
        gfsiAboveCapEnabled:$('#ccc-stress-blue-limit-enabled').checked&&$('#gfsi-above-cap-enabled').checked,
        blueCappedCompareEnabled:$('#blue-only-if-not-lower').checked,
        baseExposure:Number(v('baseExposure')),band:Number(v('band'))/100,costMultiplier:Number(v('costMultiplier')),
        allowSynthetic:form.elements.namedItem('allowSynthetic').checked,rules};
    }
    function dirty(){syncRows();if(busy)return;status.textContent=customRun?'设置已修改。请点击“生成回测”应用新设置。':'设置完成后点击“生成回测”。';status.classList.remove('error');$('#custom-stale').hidden=!customRun;}
    function load(){
      if(data)return Promise.resolve(data);
      if(!loading)loading=fetch('./custom-inputs.json?v=20261111-fit',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('历史行情读取失败，请稍后重试。');return r.json();}).then(value=>{if(value.schemaVersion!==1)throw new Error('历史行情格式无效。');data=value;return value;}).catch(e=>{loading=null;throw e;});
      return loading;
    }
    function loadDgs30(){
      if(!ratesLoading)ratesLoading=fetch('./dgs30.json').then(r=>{
        if(!r.ok)throw new Error('FRED DGS30 历史数据读取失败，请稍后重试。');
        return r.json();
      }).then(snapshot=>{
        if(snapshot.series!=='DGS30'||!snapshot.yieldsBp)throw new Error('FRED DGS30 历史数据格式无效。');
        return snapshot;
      }).catch(e=>{ratesLoading=null;throw e;});
      return ratesLoading;
    }
    write(draft);
    if(migratedBlueComparison)status.textContent='蓝点已默认启用敞口比较：抄底目标不小于当天常态/锁仓目标时才允许执行。请重新生成回测应用新设置。';
    if(migratedTools)status.textContent='已统一使用当时可交易的最高倍数ETF；蓝点跟随常态底层，旧持仓工具选择不再使用，请重新生成回测。';
    if(migratedYellow)status.textContent='已将保存的黄点设置改为条件解锁：默认TDC＜60或QQQ距52周高点不超过3%；旧持续天数不再使用，请检查后生成回测。';
    if(migratedBlueUnlock)status.textContent='黄点已默认启用“实心蓝点永久解锁”：解锁后仅新黄点才重新锁定。请重新生成回测应用新设置。';
    if(migratedCreditStack)status.textContent='CCC见顶预警已启用与信用压力或高于200日线累乘；请检查乘数并重新生成回测。每日已登记策略保持原配置。';
    if(migratedBearGate)status.textContent='原200日线清仓已改为熊市闸门：低于均线且均线较21日前下降时，常态多头受限，蓝点和 vix反转抄底仓位可执行。请重新生成回测。';
    if(migratedMomentum)status.textContent='旧动量设置已选用综合方法，可切换选品方法后重新生成回测。';
    form.addEventListener('input',dirty);form.addEventListener('change',dirty);
    async function calculate(settings,registered){
      const [panel,rates,vixTermRelease,gfsiSignals,bbOas,revisionZero,breadthSignals,ensembleSignals]=await Promise.all([
        load(),
        C.usesDgs30(settings)?loadDgs30():null,
        C.usesTriangle(settings)?fetch('./vix-term-release.json',{cache:'no-store'}).then(r=>{
          if(!r.ok)throw new Error('vix反转信号读取失败，请稍后重试。');
          return r.json();
        }):null,
        fetch('./gfsi-signals.json',{cache:'no-store'}).then(response=>{
          if(!response.ok)throw new Error('GFSI 信号读取失败，请稍后重试。');
          return response.json();
        }).catch(error=>{
          if(C.usesGfsi(settings))throw error;
          return null;
        }),
        C.usesBb(settings)?fetch('./bb-oas.json',{cache:'no-cache'}).then(r=>{
          if(!r.ok)throw new Error('BB 利差历史数据读取失败，请稍后重试。');
          return r.json();
        }):null,
        C.usesRevisionZero(settings)||C.usesRevisionAccel(settings)||C.usesSeason(settings)?fetch('./revision-zero.json',{cache:'no-cache'}).then(r=>{
          if(!r.ok)throw new Error('盈利修正周度数据读取失败，请稍后重试。');
          return r.json();
        }):null,
        C.usesBreadth(settings)?fetch('./breadth-signals.json',{cache:'no-store'}).then(r=>{
          if(!r.ok)throw new Error('宽度背离信号读取失败，请稍后重试。');
          return r.json();
        }):null,
        C.usesEnsemble(settings)?fetch('./river-signals.json',{cache:'no-cache'}).then(r=>{
          if(!r.ok)throw new Error('16 套信号读取失败，请稍后重试。');
          return r.json();
        }):null
      ]);
      const latest=getLatest();
      const vix=C.usesTriangle(settings)&&C.hasTriangleCoverage(latest.vix,vixTermRelease?.through??panel.meta.end)?latest.vix:vixTermRelease;
      const source=C.extendInputs(panel,latest.extension,rates,vix,settings,gfsiSignals,bbOas,revisionZero,breadthSignals,ensembleSignals);
      await new Promise(resolve=>setTimeout(resolve,0));
      const result=C.run(source,{
        ...settings,
        start:registered?settings.start:source.meta.start,
        end:source.meta.end
      });
      const frozenInputs=C.extendInputs(panel,null,rates,vixTermRelease,settings,gfsiSignals,bbOas,revisionZero,breadthSignals,ensembleSignals);
      return {result,frozenInputs,readings:C.readings(source,result.config)};
    }
    function renderSummary(result,source){
      const a=result.audit, signalRevision=result.sourceMeta.signalRevision;
      const host=$('#'+source+'-summary');
      host.hidden=false;
      const e=result.config.ensemble;
      if(e){
        const targets=Object.values(result.details.points).filter(p=>p.ensemble),mixed=targets.filter(p=>p.ensemble.groups.length>1).length;
        host.innerHTML=`<strong>${esc(result.config.name)}</strong><span>${result.range.start} — ${result.range.end} · ${a.days.toLocaleString()} 个交易日 · ${a.rebalanceDays} 次调仓</span><p>16 套信号参数的目标等权平均后乘 ${esc(e.scale)}，再平衡带 ${esc(Number((result.config.band*100).toFixed(1)))} 个百分点。${targets.length?`16 套结果不一致的交易日占 ${(mixed/targets.length*100).toFixed(0)}%。`:''}${C.usesSeason(result.config)?` 至少一套因财报季灯灭而做空的有 ${a.seasonShortDays} 日。`:''}${a.syntheticDays?` 含 ${a.syntheticDays} 日合成ETF持仓。`:' 未持有合成ETF。'}${a.financingDays?` 融资持仓 ${a.financingDays} 日，年利率固定5%。`:' 仓位乘系数后没有融资。'}</p>`;
        return;
      }
      host.innerHTML=`<strong>${esc(result.config.name)}</strong><span>${result.range.start} — ${result.range.end} · ${a.days.toLocaleString()} 个交易日 · ${a.rebalanceDays} 次调仓</span>${signalRevision?`<p>最优拟合信号口径 ${esc(signalRevision)} · 历史行情截至 ${esc(result.sourceMeta.end)}</p>`:''}<p>${a.limitedDays?`${a.limitedDays} 日的目标受当时可交易工具及100%资金权重限制，已按实际可实现敞口计算。`:'全部目标均可按所选工具及抄底融资规则实现。'}${result.config.bearGateEnabled?` 熊市闸门·${esc(C.BEAR_GATE_METHODS[result.config.bearGateMethod??'ma200'].label)} 减仓状态 ${a.bearGateDays} 日，常态多头受限 ${a.bearGateAppliedDays} 日。`:''}${C.usesRevisionZero(result.config)?` 零点解除闸门 ${a.revZeroReleaseDays} 天。`:''}${C.usesRevisionAccel(result.config)?` 加速灯决定仓位 ${a.revAccelDays} 日。`:''}${C.usesSeason(result.config)?` 财报季灯灭且空仓${result.config.rules.some(r=>r.id==='season'&&r.action!=='ignore')?'':'（红点清仓的除外）'}，改为做空 ${a.seasonShortDays} 日。`:''}${result.config.drawdownGateEnabled?` 回撤闸触发状态 ${a.drawdownGateDays} 日，常态多头减半 ${a.drawdownGateAppliedDays} 日。`:''}${result.config.cccStressBlueLimitEnabled?` CCC压力位蓝点限制已启用（10日波动率、跟随当日默认标的），降低最终多头目标 ${a.cccStressBlueLimitDays} 日。`:''}${a.syntheticDays?` 含 ${a.syntheticDays} 日合成ETF持仓。`:' 未持有合成ETF。'}${a.financingDays?` 融资持仓 ${a.financingDays} 日，年利率固定5%，累计利息相当于初始资金的 ${(a.financingInterestPaid*100).toFixed(2)}%。`:''}</p>`;
    }
    async function generateCustom(settings){
      if(busy)return;
      busy=true;
      form.setAttribute('aria-busy','true');
      status.classList.remove('error');
      status.textContent='正在读取每日行情并计算自定义回测…';
      const inputs=[...form.querySelectorAll('input,select,button')],previous=inputs.map(e=>e.disabled);
      inputs.forEach(e=>e.disabled=true);
      try{
        customRun=await calculate(settings,false);
        const {result,readings}=customRun;
        let saved=true;
        try{localStorage.setItem(STORAGE,JSON.stringify(result.config));}catch{saved=false;}
        $('#custom-stale').hidden=true;
        $('#export-custom-settings').disabled=false;
        $('#export-custom-daily').disabled=false;
        renderSummary(result,'custom');
        status.textContent=saved?'回测已生成，规则已保存在此浏览器。':'回测已生成，当前浏览器无法保存规则。可下载设置备份。';
        onResult(result,readings,'custom');
      }catch(error){
        status.textContent=(error.message||'回测未完成，请重试。')+(customRun?' 保留上次生成的结果。':'');
        status.classList.add('error');
      }finally{
        inputs.forEach((el,i)=>el.disabled=previous[i]);
        busy=false;
        form.removeAttribute('aria-busy');
        syncRows();
      }
    }
    async function generateRegistered(strategy){
      const {id,name,configSnapshot:settings}=strategy,current=()=>registered?.id===id;
      const status=$('#exeter-status'),button=$('#run-exeter');
      button.disabled=true;
      status.classList.remove('error');
      status.textContent=`正在计算 ${name} 历史回测…`;
      // Let the browser paint the new page first; 16 parameter sets take a second or two.
      await new Promise(resolve=>setTimeout(resolve,30));
      try{
        const run=await calculate(settings,true);
        registeredRuns.set(id,run);
        if(current())show(strategy);
        onResult(run.result,run.readings,'exeter',id);
      }catch(error){
        if(!current())return;
        status.textContent=(error.message||name+' 回测未完成，请重试。')+(registeredRuns.has(id)?' 保留上次生成的结果。':'');
        status.classList.add('error');
      }finally{button.disabled=false;}
    }
    // Point the status line, summary and export buttons at the chosen strategy.
    function show(strategy){
      registered=strategy;
      const run=registeredRuns.get(strategy.id),status=$('#exeter-status');
      $('#export-exeter-settings').disabled=$('#export-exeter-daily').disabled=!run;
      status.classList.remove('error');
      status.textContent=run?`已按 ${strategy.name} 当前登记参数计算。`:`正在准备 ${strategy.name} 历史回测…`;
      if(run)renderSummary(run.result,'exeter');
    }
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(!busy&&form.reportValidity())generateCustom(read());
    });
    $('#reset-custom').addEventListener('click',()=>{write(C.defaults());dirty();});
    $('#choose-custom-settings').addEventListener('click',()=>$('#import-custom-settings').click());
    $('#import-custom-settings').addEventListener('change',async event=>{
      const input=event.target,file=input.files[0];
      if(!file)return;
      try{
        const settings=JSON.parse(await file.text());
        const imported=C.validate(settings.config??settings);
        if(C.usesEnsemble(imported))imported.name=(imported.name+'（单套）').slice(0,40);
        write(imported);
        dirty();
        status.textContent=C.usesEnsemble(imported)?'已导入策略规则。自定义回测只算一套信号参数，不做 16 套平均，也不乘仓位系数，结果会和原策略不同。':'已导入设置。点击“生成回测”应用。';
      }catch(error){status.textContent='设置导入失败。'+error.message;status.classList.add('error');}
      finally{input.value='';}
    });
    function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    function exportSettings(run,prefix){
      if(!run)return;
      const {result:lastResult,frozenInputs}=run;
      const exportResult=lastResult.range.end>frozenInputs.meta.end
        ?C.run(frozenInputs,{...lastResult.config,end:frozenInputs.meta.end}):lastResult;
      const {config,metrics,range,audit}=exportResult;
      download(prefix+'_设置.json',JSON.stringify({config,inputHash:audit.inputHash,metrics,range,audit},null,2),'application/json;charset=utf-8');
    }
    function exportDaily(run,prefix){
      if(!run)return;
      const {result:lastResult}=run;
      if(lastResult.config.ensemble){
        const rows=[['日期','信号日','净值','QQQ净值','持仓','现金权重（负数为融资负债）','底层敞口','实际调仓','16套平均敞口','仓位系数','目标敞口','各套目标','依据']];
        for(const p of lastResult.history){const d=lastResult.details.points[p.date],e=d.ensemble;rows.push([p.date,d.signalDate,p.nav,d.benchmarkNav,d.holdings.map(([s,w])=>`${s} ${(w*100).toFixed(4)}%`).join(' / '),d.cash,d.exposure,d.rebalanced?'是':'否',e?.mean??'',e?.scale??'',d.targetExposure??'',e?.groups.map(g=>`${g.members.length} 套 ${Number(g.exposure.toFixed(4))}×（${g.state}；第 ${g.members.join('、')} 套）`).join('；')??'',d.reasons.join(' ')]);}
        saveCSV(rows,prefix);
        return;
      }
      const rows=[['日期','信号日','净值','QQQ净值','持仓','现金权重（负数为融资负债）','底层敞口','实际调仓','生效规则','依据','本期融资利息（初始资金单位）','融资年利率','CCC压力位蓝点限制已启用','CCC极端压力','波动率监测标的（当日常态底层）','10日年化实现波动率','本层前目标敞口','压力期多头上限','本层后目标敞口','本层实际限制目标','CCC数据观察日','回撤闸已启用','回撤闸触发状态','回撤闸本次减半','回撤闸参考净值','回撤闸参考峰值','回撤闸参考回撤']];
      const showBb=C.usesBb(lastResult.config),yesNo=flag=>flag?'是':'否';
      if(showBb)rows[0].push('BB观测日','BB（%）','BB200（%）','BB10（%）','BB高于线确认（未就绪按确认）','BB回落','CCC原始高于线','CCC采用的高于线状态','BB未确认跳过高于线规则','BB回落且纳指高于10日线解除封顶');
      for(const p of lastResult.history){const d=lastResult.details.points[p.date];rows.push([p.date,d.signalDate,p.nav,d.benchmarkNav,d.holdings.map(([s,w])=>`${s} ${(w*100).toFixed(4)}%`).join(' / '),d.cash,d.exposure,d.rebalanced?'是':'否',d.state,d.reasons.join(' '),d.financingInterest,d.financingAnnualRate,d.cccStressBlueLimit?'是':'否',d.cccStressBlueLimit?.active?'是':'否',d.cccStressBlueLimit?.monitorAsset??'',d.cccStressBlueLimit?.volatility??'',d.cccStressBlueLimit?.originalExposure??'',d.cccStressBlueLimit?.active?d.cccStressBlueLimit.cap??'':'',d.cccStressBlueLimit?.exposure??'',d.cccStressBlueLimit?.applied?'是':'否',d.cccStressBlueLimit?.creditSourceDate??'',d.drawdownGate?'是':'否',d.drawdownGate?.active?'是':'否',d.drawdownGate?.applied?'是':'否',d.drawdownGate?.referenceNAV??'',d.drawdownGate?.peak??'',d.drawdownGate?.drawdown??'']);
        if(showBb){
          const b=d.bb;
          rows.at(-1).push(b.date??'',b.value??'',b.ma200??'',b.ma10??'',yesNo(b.confirmed),yesNo(b.falling),
            yesNo(b.creditAboveRaw),yesNo(b.creditAbove),yesNo(b.aboveSkipped),yesNo(b.capReleased));
        }
      }
      saveCSV(rows,prefix);
    }
    function saveCSV(rows,prefix){
      const csv='\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');download(prefix+'_每日回测.csv',csv,'text/csv;charset=utf-8');
    }
    $('#export-custom-settings').addEventListener('click',()=>exportSettings(customRun,'自定义策略'));
    $('#export-custom-daily').addEventListener('click',()=>exportDaily(customRun,'自定义策略'));
    $('#export-exeter-settings').addEventListener('click',()=>exportSettings(registeredRuns.get(registered?.id),registered?.name));
    $('#export-exeter-daily').addEventListener('click',()=>exportDaily(registeredRuns.get(registered?.id),registered?.name));
    return {generate:generateRegistered,show};
  }
  root.CustomControls=Object.freeze({attach});
})(window);
