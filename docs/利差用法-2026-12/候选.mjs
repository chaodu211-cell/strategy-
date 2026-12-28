// 现役设置和十九种候选用法。每个候选是一个函数：拿到现役设置的副本，改成候选。
import {readFileSync} from 'node:fs';
export const clone=x=>structuredClone(x);
const REG={ex:'custom-exeter-gfsi-top-2',rv:'custom-exeter-river-hurt'};
export const settings=f=>JSON.parse(readFileSync(new URL('../../tracking/registrations/'+REG[f]+'.json',import.meta.url),'utf8')).configSnapshot;
// 第 10 版：固定种子 [20261228, 10] 抽一次，顺序是 [BB 长均线, 短均线, 斜率天数, QQQ 短均线]
export const BB_SETS=[[220,12,4,9],[171,9,3,12],[227,10,2,11],[239,11,4,10],[234,11,3,11],[204,8,3,12],[195,8,2,10],[178,9,2,8],[210,10,2,10],[206,9,4,8],[163,11,2,9],[184,11,2,11],[221,12,4,9],[188,12,3,10],[191,8,4,8],[165,9,3,12]];
const rule=(c,id)=>c.rules.find(r=>r.id===id),CUTS=['ccc_top','ccc_stress','ccc_above'];
const noCuts=c=>{for(const id of CUTS)rule(c,id).action='ignore';return c;},noCap=c=>Object.assign(c,{cccStressBlueLimitEnabled:false,gfsiAboveCapEnabled:false,cccStressBbReleaseEnabled:false});
const lift=by=>({lift:['stress','above','top'],liftBy:by});
// 急升：CCC 的 w 日变化到过去一年第 thr 分位
const spike=w=>({kind:'spike',src:'ccc',w,thr:95}),high={kind:'high',src:'ccc',w:21,thr:95,near:5,cool:63},fall={kind:'fall',src:'ccc',w:42,thr:95,look:20,dd:10,cool:20};
export const buy=(c,days,value=4)=>{Object.assign(rule(c,'ccc_bot'),{action:'scale',value,days,priority:94});return c;};
const X=(c,x)=>Object.assign(c,{x:structuredClone(x)});
export const V={
  '现役':c=>c,
  '1 转差就限仓':c=>Object.assign(noCuts(c),{x:{capOrd:'above',capBot:'above'}}),
  '2 只改普通多头':c=>Object.assign(noCuts(c),{x:{capOrd:'aboveOrStress'}}),
  '3 只改抄底仓':c=>Object.assign(c,{x:{capBot:'aboveOrStress'}}),
  '4 转差或压力就限仓':c=>Object.assign(noCuts(c),{x:{capOrd:'aboveOrStress',capBot:'aboveOrStress'}}),
  '5 见底当抄底信号':c=>buy(c,20),
  '6 闸门减仓时不叠加':c=>Object.assign(c,{x:lift('gate')}),
  '7 修复日放开减仓':c=>Object.assign(c,{x:lift('heal')}),
  '8 vix反转也限高':c=>Object.assign(c,{x:{capBy:{triangle:'before'}}}),
  '9 转差时拿QQQ':c=>Object.assign(c,{x:{qqqWhenAbove:true}}),
  '10 River各套BB参数':c=>Object.assign(c,c.ensemble?{x:{bbSets:BB_SETS}}:{}),
  // 第三轮：急升和扩散
  '11 急升日减半':c=>X(c,{sig:spike(42),use:'cut'}),
  '12 急升日封顶':c=>X(c,{sig:spike(42),use:'cap'}),
  '13 高位急升算见顶':c=>X(c,{sig:high,use:'top'}),
  '14 高位急升清仓':c=>X(c,{sig:high,use:'flat',days:63}),
  '15 急升回落抄底':c=>X(buy(c,53),{sig:fall,use:'bottom'}),
  '16 扩散到投资级再减':c=>X(c,{sig:{kind:'ig',n:200},use:'deeper',deep:.25}),
  '17 见顶要BB确认':c=>X(c,{sig:{kind:'conf'},use:'gateTop'}),
  '18 压力要BB确认':c=>X(c,{sig:{kind:'stress',thr:95},use:'gateStress'}),
  // 第四轮：见顶减仓按信用状况恢复
  '19 见顶回到均线下就恢复':c=>X(c,{topRel:{k:1,once:false}}),
  // 对照，不是候选
  't 去掉见顶':c=>{rule(c,'ccc_top').action='ignore';return c;},
  'a 去掉三条减仓':noCuts,
  'b 去掉封顶':noCap,
  'c 利差规则全去掉':c=>Object.assign(noCap(noCuts(c)),{cccAboveBbConfirmEnabled:false}),
};
// 第 16 版要用仓库里没有的 BAA10Y，没给就跳过
export const pick=(f,names)=>Object.keys(V).filter(v=>v!=='现役'&&(f==='rv'||!v.startsWith('10 '))&&(names.length?names.includes(v.split(' ')[0]):/^\d/.test(v))).filter(v=>!v.startsWith('16 ')||process.env.BAA10Y||void console.log('没有设环境变量 BAA10Y，跳过第 16 版'));
