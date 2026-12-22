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
  // 两个目标之间 16 套怎么变：平均值，以及每种结果的套数。
  function change(before,after){
    const text=e=>e.groups.map(g=>`${g.members.length} 套 ${num(g.exposure)}×`).join('、');
    if(!before||!after||(Math.abs(before.mean-after.mean)<1e-9&&text(before)===text(after)))return '';
    return `16 套平均由 ${num(before.mean)}× 变为 ${num(after.mean)}×（之前 ${text(before)}；现在 ${text(after)}）`;
  }
  const PARAMS=[['红点',[['red_q','实心红点：温度分位门槛（%）'],['red_win','实心红点：分位窗口（交易日）'],['redad_q','空心红点：温度分位门槛（%）'],['redad_win','空心红点：分位窗口（交易日）'],['red_persist','红点：连续天数']]],
    ['蓝点',[['blue_th','蓝点温度上限'],['blue_vix','VIX 下限']]],
    ['黄点',[['tdc_th','TDC 门槛'],['tdc_persist','TDC 连续天数'],['tdc_ddhi','距一年高点跌幅：起（%）'],['tdc_ddlo','距一年高点跌幅：止（%）'],['tdc_rearm','TDC 重新就绪线']]],
    ['CCC 利差',[['ccc_pct','压力分位门槛'],['ccc_pctwin','分位窗口（交易日）'],['ccc_mascale','200 日均线长度倍数'],['ccc_near','见顶预警：离高点多近（%）'],['ccc_cool','见顶预警：冷却天数']]],
    ['GFSI',[['gf_p','压力分位门槛'],['gf_r','20 日跌幅门槛（%）'],['gf_look','分位回看天数'],['gf_ma','趋势均线（交易日）'],['gf_slope','均线斜率天数'],['gf_cool','冷却天数']]]];
  root.StrategyCopy=Object.freeze({of,count,groupRows,change,num,PARAMS});
})(typeof window!=='undefined'?window:globalThis);
