(function(root){
  'use strict';
  const $=s=>document.querySelector(s);
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function attach(onResult,getLatest){
    const C=root.CustomBacktest,status=$('#custom-status'),button=$('#run-custom');
    let data,loading,ratesLoading,lastResult,frozenInputs;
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
    async function generate(settings){
      button.disabled=true;
      status.classList.remove('error');
      status.textContent='正在计算 Exeter 历史回测…';
      try{
        const [panel,rates,vixTermRelease,gfsiSignals,bbOas,revisionZero,breadthSignals]=await Promise.all([
          load(),
          C.usesDgs30(settings)?loadDgs30():null,
          C.usesTriangle(settings)?fetch('./vix-term-release.json',{cache:'no-store'}).then(r=>{
            if(!r.ok)throw new Error('vix反转信号读取失败，请稍后重试。');
            return r.json();
          }):null,
          fetch('./gfsi-signals.json',{cache:'no-store'}).then(response=>{
            if(!response.ok)throw new Error('GFSI 底部信号读取失败，请稍后重试。');
            return response.json();
          }).catch(error=>{
            if(C.usesGfsi(settings))throw error;
            return null;
          }),
          C.usesBb(settings)?fetch('./bb-oas.json',{cache:'no-cache'}).then(r=>{
            if(!r.ok)throw new Error('BB 利差历史数据读取失败，请稍后重试。');
            return r.json();
          }):null,
          C.usesRevisionZero(settings)?fetch('./revision-zero.json',{cache:'no-cache'}).then(r=>{
            if(!r.ok)throw new Error('盈利修正周度数据读取失败，请稍后重试。');
            return r.json();
          }):null,
          C.usesBreadth(settings)?fetch('./breadth-signals.json',{cache:'no-store'}).then(r=>{
            if(!r.ok)throw new Error('宽度背离信号读取失败，请稍后重试。');
            return r.json();
          }):null
        ]);
        const latest=getLatest();
        const vix=C.usesTriangle(settings)&&C.hasTriangleCoverage(latest.vix,vixTermRelease?.through??panel.meta.end)?latest.vix:vixTermRelease;
        const source=C.extendInputs(panel,latest.extension,rates,vix,settings,gfsiSignals,bbOas,revisionZero,breadthSignals);
        await new Promise(resolve=>setTimeout(resolve,0));
        const result=C.run(source,{
          ...settings,
          start:settings.start,
          end:source.meta.end
        });
        frozenInputs=C.extendInputs(panel,null,rates,vixTermRelease,settings,gfsiSignals,bbOas,revisionZero,breadthSignals);
        lastResult=result;
        $('#export-custom-settings').disabled=false;$('#export-custom-daily').disabled=false;
        const a=result.audit, signalRevision=source.meta.signalRevision;
        $('#custom-summary').hidden=false;
        $('#custom-summary').innerHTML=`<strong>${esc(result.config.name)}</strong><span>${result.range.start} — ${result.range.end} · ${a.days.toLocaleString()} 个交易日 · ${a.rebalanceDays} 次调仓</span>${signalRevision?`<p>最优拟合信号口径 ${esc(signalRevision)} · 历史行情截至 ${esc(source.meta.end)}</p>`:''}<p>${a.limitedDays?`${a.limitedDays} 日的目标受当时可交易工具及100%资金权重限制，已按实际可实现敞口计算。`:'全部目标均可按所选工具及抄底融资规则实现。'}${result.config.bearGateEnabled?` 熊市闸门·${esc(C.BEAR_GATE_METHODS[result.config.bearGateMethod??'ma200'].label)} 减仓状态 ${a.bearGateDays} 日，常态多头受限 ${a.bearGateAppliedDays} 日。`:''}${C.usesRevisionZero(result.config)?` 零点解除闸门 ${a.revZeroReleaseDays} 天。`:''}${result.config.drawdownGateEnabled?` 回撤闸触发状态 ${a.drawdownGateDays} 日，常态多头减半 ${a.drawdownGateAppliedDays} 日。`:''}${result.config.cccStressBlueLimitEnabled?` CCC压力位蓝点限制已启用（10日波动率、跟随当日默认标的），降低最终多头目标 ${a.cccStressBlueLimitDays} 日。`:''}${a.syntheticDays?` 含 ${a.syntheticDays} 日合成ETF持仓。`:' 未持有合成ETF。'}${a.financingDays?` 融资持仓 ${a.financingDays} 日，年利率固定5%，累计利息相当于初始资金的 ${(a.financingInterestPaid*100).toFixed(2)}%。`:''}</p>`;
        status.textContent='已按 Exeter 当前登记参数计算。';
        onResult(result,C.readings(source,result.config));
      }catch(error){
        status.textContent=(error.message||'回测未完成，请重试。')+(lastResult?' 保留上次回测结果。':'');
        status.classList.add('error');
        throw error;
      }finally{button.disabled=false;}
    }
    function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    $('#export-custom-settings').addEventListener('click',()=>{
      if(!lastResult)return;
      const exportResult=lastResult.range.end>frozenInputs.meta.end
        ?C.run(frozenInputs,{...lastResult.config,end:frozenInputs.meta.end}):lastResult;
      const {config,metrics,range,audit}=exportResult;
      download('Exeter_设置.json',JSON.stringify({config,inputHash:audit.inputHash,metrics,range,audit},null,2),'application/json;charset=utf-8');
    });
    $('#export-custom-daily').addEventListener('click',()=>{
      if(!lastResult)return;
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
      const csv='\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');download('Exeter_每日回测.csv',csv,'text/csv;charset=utf-8');
    });
    return generate;
  }
  root.CustomControls=Object.freeze({attach});
})(window);
