// 快速引擎：只算每天的目标和净值，不拼说明文字，一次几毫秒到几十毫秒。规则逐条照 public/custom-backtest.js，
// 只支持 Exeter 和 Exeter-River 用到的功能，别的设置会直接报错。和网站引擎逐日核对见 核对.mjs。
// 网站引擎没有的候选开关写在 cfg.x 里：
//   capOrd / capBot：'legacy'（默认，只在压力和 GFSI限高 时）| 'above'（转差时）| 'aboveOrStress'，普通多头 / 抄底仓和蓝点在什么信用状态下封顶
//   capBy：{triangle:'before'}，vix反转 也用 GFSI限高 的条件
//   lift + liftBy：三条利差减仓里哪几条、在哪些日子不生效（'gate' 熊市闸门在减仓，'heal' 修复日）
//   qqqWhenAbove：转差时不拿 SOXX
//   bbSets：River 每套自己的 [BB 长均线, 短均线, 斜率天数, QQQ 短均线]
//   sig + use：急升和扩散（第 11 版起）。sig 是哪串信号，见 signalOf；use 是拿它做什么：
//     cut 当天算“高于线”减仓 | cap 当天普通多头封顶 | flat 之后 days 天普通多头清仓 | top 也算见顶预警 | bottom 当抄底信号
//     deeper 高于线减仓改用 deep | gateTop / gateStress 不在这些日子的见顶 / 压力作废
//   topRel：{k,once}，CCC 连续 k 天不高于自己的均线，见顶减仓就先不生效；once 为真时这次预警直接作废，否则重新站上又恢复
// 错开日期的对照走 env：shiftAbove（转差日）、shiftLift（减仓不生效的日子，含 topRel）、bot（见底日）、shiftSig（sig 那串信号）。
import {readFileSync} from 'node:fs';
const read=f=>JSON.parse(readFileSync(new URL('../../'+f,import.meta.url),'utf8'));
const ORDER=['red','red_ad','blue','blue_soft','yellow','ccc_top','ccc_bot','ccc_stress','ccc_above','triangle','gfsi','breadth','gfsi_top','rev_accel','season','season_hurt'];
const SORTIDX={triangle:2.5,gfsi:2.6};
export const EDEF={mom:{lookback:126,skip:21,wShort:21,wLong:63,bondLag:1,bondLookback:126,onBp:50,offBp:40},ens:1,cap:{rb:.5,maxe:3,w:10},qw:10,bb:{short:10,long:200,slope:3},rz:63,fr:.05};
let D;
export function data(){
  if(D)return D;
  const P=read('public/custom-inputs.json'),T=P.dates.length,n=P.symbols.length;
  const vix=read('public/vix-term-release.json'),gf=read('public/gfsi-signals.json'),bb=read('public/bb-oas.json'),rz=read('public/revision-zero.json'),dg=read('public/dgs30.json').yieldsBp,riv=read('public/river-signals.json');
  const ret=new Float64Array(T*n),cost=new Float64Array(T*n),trad=new Int32Array(T),sig=new Int32Array(T);
  for(let t=0;t<T;t++){for(let j=0;j<n;j++){ret[t*n+j]=P.returns[t][j]===null?NaN:P.returns[t][j];cost[t*n+j]=P.costs[t][j];}trad[t]=P.tradable[t];sig[t]=P.signals[t]??0;}
  const day=P.dates.map(d=>Date.parse(d)/864e5),gap=new Float64Array(T);for(let t=1;t<T;t++)gap[t]=day[t]-day[t-1];
  const flag=o=>Uint8Array.from(P.dates,d=>Object.hasOwn(o??{},d)?1:0);
  const tri=flag(vix.events),gev=Uint8Array.from(P.dates,d=>Object.hasOwn(gf.events,d)||Object.hasOwn(gf.restarts??{},d)?1:0),top=flag(gf.tops);
  // 盈利零点窗口的起点
  const zero=[];{let prev=0;for(const [d,x13,a8] of rz.weekly){const s=a8==null?0:Math.sign(a8);if(s>0&&prev<0&&x13!=null&&x13<0)zero.push(d);if(s!==0)prev=s;}}
  const zstart=[];{let s=0;for(const e of zero){while(s<T&&P.dates[s]<=e)s++;if(s===T)break;zstart.push(s);}}
  const rows=new Map(rz.season.rows.map(r=>[r[0],r[1]===1])),seasonOff=Uint8Array.from(P.dates,d=>rows.get(d.slice(0,7))===false?1:0);
  // 按 CCC 读数的来源日对齐另一条利差（BB、Baa）
  const align=obs=>{const bd=Object.keys(obs).sort(),bv=new Float64Array(T).fill(NaN);
    for(let t=0;t<T;t++){const s=P.readings?.[t]?.[5];if(!/^\d{4}-\d{2}-\d{2}$/.test(s??''))continue;let lo=0,hi=bd.length;while(lo<hi){const m=(lo+hi)>>1;if(bd[m]<=s)lo=m+1;else hi=m;}const d=bd[lo-1],v=obs[d];if(!Number.isFinite(v)||Date.parse(s)-Date.parse(d)>7*864e5)continue;bv[t]=v;}
    return bv;};
  const bv=align(bb.observations),cv=Float64Array.from(P.readings,r=>r?.[2]??NaN);
  const month=P.dates.map(d=>d.slice(0,7)),week=P.dates.map(d=>{const x=new Date(d+'T00:00:00Z');return +x-((x.getUTCDay()+6)%7)*864e5;});
  const bond=new Float64Array(T).fill(NaN);for(let t=0;t<T;t++){const v=dg[P.dates[t]];if(Number.isInteger(v))bond[t]=v;}
  const sym=P.symbols.map(s=>s.symbol),ix=s=>sym.indexOf(s),lev=P.symbols.map(s=>s.leverage);
  const pick=(t,f)=>{const c=P.symbols.map((s,i)=>({...s,i})).filter(s=>(trad[t]&(1<<s.i))&&s.symbol!=='BIL'&&f(s)).sort((a,b)=>Math.abs(b.leverage)-Math.abs(a.leverage)||Number(a.synthetic)-Number(b.synthetic)||a.i-b.i);return c.length?c[0].i:-1;};
  const tQ=new Int8Array(T),tS=new Int8Array(T),tN=new Int8Array(T);for(let t=0;t<T;t++){tQ[t]=pick(t,s=>s.leverage>0&&s.underlying==='QQQ');tS[t]=pick(t,s=>s.leverage>0&&s.underlying==='SOXX');tN[t]=pick(t,s=>s.leverage<0);}
  const tdc=Float64Array.from(P.yellowContext.tdc,v=>v==null?NaN:v),dd52=Float64Array.from(P.yellowContext.qqqDrawdown52,v=>v==null?NaN:v);
  // River
  const rm=new Map(riv.dates.map((d,i)=>[d,riv.codes[i]]));
  const mem=Array.from({length:16},(_,m)=>{const s=new Int32Array(T),tr=new Uint8Array(T);for(let t=0;t<T;t++){const c=rm.get(P.dates[t])?.[m]??0;s[t]=c&511;tr[t]=c&512?1:0;}return {sig:s,tri:tr};});
  const bot=Uint8Array.from(sig,v=>v&64?1:0);
  return D={bot,T,n,ret,cost,trad,sig,dates:P.dates,gap,day,tri,gev,top,zstart,seasonOff,bv,month,week,bond,sym,lev,tQ,tS,tN,tdc,dd52,mem,q:ix('QQQ'),s:ix('SOXX'),bil:ix('BIL'),cv,align,cache:new Map()};
}
const memo=(k,f)=>{const c=D.cache;if(c.size>400){for(const q of c.keys())if(q[0]==='g'||q[0]==='m')c.delete(q);}if(!c.has(k))c.set(k,f());return c.get(k);};
const bbMean=n=>memo('bb'+n,()=>{const {T,bv}=D,o=new Float64Array(T).fill(NaN);for(let t=n-1;t<T;t++){let s=0,ok=true;for(let i=t-n+1;i<=t;i++){if(bv[i]!==bv[i]){ok=false;break;}s+=bv[i];}if(ok)o[t]=Number((s/n).toFixed(12));}return o;});
const volOf=(j,w)=>memo('v'+j+'_'+w,()=>{const {T,n,ret}=D,o=new Float64Array(T).fill(NaN);for(let t=w-1;t<T;t++){let s=0,ok=true;for(let i=t-w+1;i<=t;i++){const r=ret[i*n+j];if(r!==r){ok=false;break;}s+=r;}if(!ok)continue;const m=s/w;let v=0;for(let i=t-w+1;i<=t;i++)v+=(ret[i*n+j]-m)**2;o[t]=Math.sqrt(v/(w-1))*Math.sqrt(252);}return o;});
const upOf=Q=>memo('u'+Q,()=>{const {T,n,ret,q}=D,o=new Uint8Array(T);for(let t=Q-1;t<T;t++){let l=1,s=1,ok=true;for(let i=t-Q+2;i<=t;i++){const r=ret[i*n+q];if(r!==r){ok=false;break;}l*=1+r;s+=l;}o[t]=ok&&l>s/Q?1:0;}return o;});
const gateOf=ens=>memo('g'+ens,()=>{
  const {T,n,ret,q,bil,month}=D,P=new Float64Array(T),CR=new Float64Array(T),S=new Float64Array(T+1);P[0]=1;CR[0]=1;S[1]=1;
  for(let t=1;t<T;t++){P[t]=P[t-1]*(1+ret[t*n+q]);CR[t]=CR[t-1]*(1+ret[t*n+bil]);S[t+1]=S[t]+P[t];}
  const me=[];for(let i=0;i+1<T;i++)if(month[i]!==month[i+1])me.push(i);
  const sc=a=>a.map(x=>Math.max(1,Math.round(x*ens))),TR=sc([150,200,250]),SL=sc([10,21,42]),MA=sc([150,200,250]),MO=sc([8,10,12]),MM=sc([9,12,15]);
  const below=(a,b)=>a/b<1-1e-12,ma=(k,i)=>i>=k-1?(S[i+1]-S[i+1-k])/k:NaN,o=new Float64Array(T);let j=-1;
  for(let t=0;t<T;t++){while(j+1<me.length&&me[j+1]<=t-1)j++;
    let a=0;for(const k of TR)for(const l of SL){const m=ma(k,t),g=t-l>=0?ma(k,t-l):NaN;if(!(m===m&&g===g&&below(P[t],m)&&below(m,g)))a++;}
    let b=0;for(const k of MA){const m=ma(k,t);if(!(m===m&&below(P[t],m)))b++;}
    const e=j>=0?me[j]:-1;let c=0;for(const m of MO){const rd=j>=m-1;let av=0;if(rd){for(let i=j-m+1;i<=j;i++)av+=P[me[i]];av/=m;}if(!(rd&&below(P[e],av)))c++;}
    let d=0;for(const L of MM){const rd=j>=L,x=rd?me[j-L]:0;if(!(rd&&below(P[e]/P[x],CR[e]/CR[x])))d++;}
    o[t]=(a/9+b/3+c/3+d/3)/4;}
  return o;});
function momentum(m){
  return memo('m'+JSON.stringify(m),()=>{
    const {T,n,ret,q,s,month,week,bond}=D,o=new Uint8Array(T),gross=(j,a,b)=>{let g=1;for(let i=a+1;i<=b;i++)g*=1+ret[i*n+j];return g;};
    const votes=[105,116,126,137,147].map(x=>Math.max(1,Math.round(x*m.lookback/126)));
    let monthly=0,sel=0,locked=false,act=false;
    for(let t=0;t<T;t++){
      const ms=t===0||month[t]!==month[t-1];
      if(ms){locked=false;if(t>=m.lookback){const e=t-m.skip;let v=0,c=0;for(const lb of votes){if(t<lb)continue;c++;if(gross(s,t-lb,e)>gross(q,t-lb,e))v++;}if(v*2>c)monthly=1;if(v*2<c)monthly=0;}}
      const was=act,ob=t-m.bondLag>=0?bond[t-m.bondLag]:NaN,ba=t-m.bondLag-m.bondLookback>=0?bond[t-m.bondLag-m.bondLookback]:NaN;
      if(ob===ob&&ba===ba)act=ob-ba>=(was?m.offBp:m.onBp);
      if(monthly===1){const wc=!ms&&sel===1&&week[t]!==week[t-1],rel=!ms&&was&&!act&&!locked;
        if(ms||wc||rel){const ch=d=>gross(s,t-d,t)/gross(q,t-d,t)-1;locked=ch(m.wShort)<0&&ch(m.wLong)<0;}}
      sel=monthly===1&&!locked&&!act?1:0;o[t]=sel;
    }
    return o;});
}
// 投资级一档：FRED 的 BAA10Y（穆迪 Baa 减 10 年期国债），不进仓库，用环境变量 BAA10Y 指向下载的 CSV
const baa=()=>memo('BAA',()=>{const p=process.env.BAA10Y;if(!p)throw new Error('先下载 https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAA10Y ，再用环境变量 BAA10Y 指向它');
  return D.align(Object.fromEntries(readFileSync(p,'utf8').split(/\r?\n/).map(l=>l.split(',')).filter(a=>/^\d{4}-/.test(a[0])&&a[1]&&Number.isFinite(+a[1])).map(a=>[a[0],+a[1]])));});
const meanOf=(key,v,n)=>memo('a'+key+n,()=>{const {T}=D,o=new Float64Array(T).fill(NaN);for(let t=n-1;t<T;t++){let s=0;for(let i=t-n+1;i<=t;i++)s+=v[i];o[t]=s===s?Number((s/n).toFixed(12)):NaN;}return o;});
// w 日变化（w=0 就是水平本身）在过去 252 天里的分位，和利差模型的“压力”同一种算法
const rankOf=(key,w)=>memo('p'+key+w,()=>{const {T}=D,v=key==='bb'?D.bv:D.cv,c=new Float64Array(T).fill(NaN),o=new Float64Array(T).fill(NaN);
  for(let t=w;t<T;t++)c[t]=w?Number((v[t]-v[t-w]).toFixed(9)):v[t];
  for(let t=251;t<T;t++){let k=0,ok=c[t]===c[t];for(let i=t-251;ok&&i<=t;i++){if(c[i]!==c[i])ok=false;else if(c[i]<=c[t])k++;}if(ok)o[t]=k*100/252;}return o;});
export function signalOf(s){return memo('s'+JSON.stringify(s),()=>{
  const {T,dd52}=D,o=new Uint8Array(T);
  if(s.kind==='ig'){const v=baa(),m=meanOf('baa',v,s.n);for(let t=0;t<T;t++)o[t]=v[t]>m[t]?1:0;return o;}
  if(s.kind==='stress'){const r=rankOf('bb',0);for(let t=0;t<T;t++)o[t]=r[t]!==r[t]||r[t]>=s.thr?1:0;return o;}
  const src=s.src==='both'?['ccc','bb']:[s.src],R=src.map(k=>rankOf(k,s.w)),sp=new Uint8Array(T);for(let t=0;t<T;t++)sp[t]=R.every(r=>r[t]>=s.thr)?1:0;
  if(s.kind==='spike')return sp;
  // 事件：满足条件的第一天报，距上一次满足条件不超过 cool 天的不再报
  const v=s.src==='bb'?D.bv:D.cv,m=s.kind==='fall'?meanOf(s.src,v,10):null;let seen=-1e9,last=-1e9;
  for(let t=0;t<T;t++){if(sp[t])seen=t;const on=s.kind==='high'?sp[t]&&dd52[t]>=-s.near/100:t-seen<s.look&&v[t]<m[t]&&m[t]<m[t-3]&&dd52[t]<=-s.dd/100;if(on){if(t-last>s.cool)o[t]=1;last=t;}}
  return o;});}
const rule=(cfg,id)=>cfg.rules.find(r=>r.id===id);
// 把一份规则编译成数组形式
function compile(cfg){
  const on=id=>{const r=rule(cfg,id);return r&&r.action!=='ignore'?r:null;};
  for(const id of ['blue_soft','breadth','rev_accel','season'])if(on(id))throw new Error('快速引擎不支持 '+id);
  if(cfg.drawdownGateEnabled||!cfg.bearGateEnabled||cfg.bearGateMethod!=='ensemble'||cfg.asset!=='momentum'||!cfg.allowSynthetic)throw new Error('快速引擎不支持这份设置');
  const blue=on('blue');if(blue&&(blue.action!=='blue_ladder'||blue.exitOnWarning||(blue.asset??'inherit')!=='inherit'||blue.onlyIfNotLower===false))throw new Error('蓝点设置不支持');
  for(const id of ['triangle','gfsi'])if(on(id)&&(on(id).action!=='scale'||on(id).exitOnWarning))throw new Error(id+' 设置不支持');
  for(const id of ['red','red_ad','yellow','gfsi_top'])if(on(id)&&on(id).action!=='flat')throw new Error(id+' 设置不支持');
  for(const id of ['ccc_top','ccc_stress','ccc_above'])if(on(id)&&on(id).action!=='scale')throw new Error(id+' 设置不支持');
  if(on('ccc_bot')&&on('ccc_bot').action!=='scale')throw new Error('ccc_bot 设置不支持');
  const ord=['red','red_ad','blue','yellow','ccc_top','ccc_bot','ccc_stress','ccc_above','triangle','gfsi','gfsi_top'].filter(on).sort((a,b)=>rule(cfg,b).priority-rule(cfg,a).priority||(SORTIDX[a]??ORDER.indexOf(a))-(SORTIDX[b]??ORDER.indexOf(b)));
  return {on,ord};
}
// 每个成员的目标。返回 {exp,w,tool,vs,gs,why}
export function targets(cfg,knobs={},env={}){
  data();const d=D,{T}=d,K={...EDEF,...knobs,mom:{...EDEF.mom,...knobs.mom},cap:{...EDEF.cap,...knobs.cap},bb:{...EDEF.bb,...knobs.bb}};
  const x=cfg.x??{},{on,ord}=compile(cfg);
  const sel=momentum(K.mom),gate0=gateOf(K.ens),bbL=bbMean(K.bb.long),bbS=bbMean(K.bb.short),up=upOf(K.qw);
  const conf=new Uint8Array(T),fall=new Uint8Array(T),bv=d.bv;
  for(let t=0;t<T;t++){conf[t]=bbL[t]!==bbL[t]||bv[t]>bbL[t]?1:0;const p=t-K.bb.slope>=0?bbS[t-K.bb.slope]:NaN;fall[t]=bbS[t]===bbS[t]&&p===p&&bv[t]<bbS[t]&&bbS[t]<p?1:0;}
  const rz=new Uint8Array(T);if(cfg.revisionZeroGateReleaseEnabled)for(const s of d.zstart)rz.fill(1,s,Math.min(T,s+K.rz));
  const vQ=volOf(d.q,K.cap.w),vS=volOf(d.s,K.cap.w),cap=new Float64Array(T),capQ=new Float64Array(T),rdy=new Uint8Array(T);
  for(let t=0;t<T;t++){const v=sel[t]?vS[t]:vQ[t];if(v===v){rdy[t]=1;cap[t]=Math.min(K.cap.maxe,v===0?Infinity:K.cap.rb/v);const vq=vQ[t];capQ[t]=Math.min(K.cap.maxe,vq===0?Infinity:K.cap.rb/vq);}}
  const G=new Float64Array(T),gOn=new Uint8Array(T);for(let t=0;t<T;t++){G[t]=gate0[t];gOn[t]=gate0[t]<1-1e-12&&!rz[t]?1:0;}
  const heal=new Uint8Array(T);for(let t=0;t<T;t++)heal[t]=fall[t]&&up[t]?1:0;
  const own=x.sig?(x.sig.kind==='conf'?conf:signalOf(x.sig)):null,sg=own&&env.shiftSig?shifted(own,env.shiftSig,cfg):own;
  const S={d,K,cfg,x,on,ord,sel,G,gOn,conf,fall,up,heal,cap,capQ,rdy,sg};
  const bit={top:32,gateTop:32,gateStress:128}[x.use],edit=m=>bit?{...m,sig:Int32Array.from(m.sig,(v,t)=>x.use==='top'?(sg[t]?v|bit:v):sg[t]?v:v&~bit)}:m;
  const list=(cfg.ensemble?(env.members??d.mem):[{sig:env.sig??d.sig,tri:env.tri??d.tri}]).map(edit);
  return {S,mem:list.map((m,i)=>member(x.bbSets?{...S,...bbOwn(S,x.bbSets[i])}:S,m,env))};
}
// 第 10 版：每套各用各的 BB 均线、BB 短均线、斜率天数和 QQQ 短均线；引擎常数被扰动时按同样的比例缩放
function bbOwn(S,[L,s,k,q]){const {d,K}=S,{T,bv}=d,sc=(v,a,b,m)=>Math.max(m,Math.round(v*a/b)),l=sc(L,K.bb.long,200,1),h=sc(s,K.bb.short,10,2),z=sc(k,K.bb.slope,3,1),w=sc(q,K.qw,10,3);
  return memo('b'+[l,h,z,w],()=>{const a=bbMean(l),b=bbMean(h),up=upOf(w),conf=new Uint8Array(T),heal=new Uint8Array(T);for(let t=0;t<T;t++){conf[t]=a[t]!==a[t]||bv[t]>a[t]?1:0;const p=t-z>=0?b[t-z]:NaN;heal[t]=b[t]===b[t]&&p===p&&bv[t]<b[t]&&b[t]<p&&up[t]?1:0;}return {conf,heal};});}
function aboveOf(m,cfg,conf,d){const o=new Uint8Array(d.T);for(let t=0;t<d.T;t++)o[t]=(m.sig[t]&256)&&(!cfg.cccAboveBbConfirmEnabled||conf[t])?1:0;return o;}
export function shifted(o,k,cfg){const d=D,a=d.dates.findIndex(x=>x>=cfg.start),b=d.dates.findLastIndex(x=>x<=cfg.end),n=b-a+1,r=o.slice();for(let t=a;t<=b;t++)r[t]=o[a+((t-a-k)%n+n)%n];return r;}
function relOf(m,{k,once},T){const o=new Uint8Array(T);let run=0,dead=false;for(let t=0;t<T;t++){const s=m.sig[t];if(s&32)dead=false;run=s&256?0:run+1;if(run>=k)dead=true;o[t]=(once?dead:run>=k)?1:0;}return o;}
function member(S,m,env){
  const {d,cfg,x,on,ord,sel,G,gOn,conf,heal,cap,capQ,rdy,sg}=S,{T,lev,bil}=d,sig=m.sig,tri=m.tri,gev=env.gev??d.gev,top=env.top??d.top,bot=x.use==='bottom'?sg:env.bot??d.bot,sOff=d.seasonOff;
  const r=Object.fromEntries(ord.map(id=>[id,on(id)])),hurt=on('season_hurt'),u=r.yellow?.unlock,B=cfg.baseExposure;
  const capOrd=x.capOrd??'legacy',capBot=x.capBot??'legacy',lift=new Set(x.lift??[]),release=cfg.cccStressBbReleaseEnabled,capOn=cfg.cccStressBlueLimitEnabled===true;
  const aboveCap=env.shiftAbove?shifted(aboveOf(m,cfg,conf,d),env.shiftAbove,cfg):null; // 错位对照：封顶用的转差日整体平移
  const last={red:-1e9,red_ad:-1e9,blue:-1e9,ccc_top:-1e9,triangle:-1e9,gfsi:-1e9,gfsi_top:-1e9,ccc_bot:-1e9,sg:-1e9};let locked=false,blueN=0,stressLast=-1e9;
  const exp=new Float64Array(T),w=new Float64Array(T),tool=new Int8Array(T).fill(-1),vs=new Int32Array(T),gs=new Int32Array(T),why=new Int8Array(T).fill(-1),capd=new Uint8Array(T),above=new Uint8Array(T);
  const cut=x.use==='cut',capO=x.use==='cap',flat=x.use==='flat',deep=x.use==='deeper'; // 急升和扩散
  const isBottom=id=>id==='triangle'||id==='gfsi'||id==='ccc_bot';
  let t=0,raw=0,mask=0,stressBit=false,aboveBit=false,cred=null,stack=null;const A=[];
  const LD0=x.liftBy==='gate'?gOn:heal,LD=env.shiftLift?shifted(LD0,env.shiftLift,cfg):LD0,qa=x.qqqWhenAbove===true;let qOnly=false;
  const TR0=x.topRel?relOf(m,x.topRel,T):null,TR=TR0&&env.shiftLift?shifted(TR0,env.shiftLift,cfg):TR0;
  const topDays=r.ccc_top?.days??0,canStack=r.ccc_top&&r.ccc_top.stackWithCredit!==false,lS=lift.has('stress'),lA=lift.has('above'),lT=lift.has('top'),bs=r.blue?.steps??10;
  const act=id=>{switch(id){case 'yellow':return locked;case 'ccc_stress':return stressBit&&!(lS&&LD[t]);case 'ccc_above':return (aboveBit||(cut&&sg[t]===1))&&!(lA&&LD[t]);case 'gfsi_top':return t-last.gfsi_top<r.gfsi_top.days||(flat&&t-last.sg<x.days);
    case 'blue':return t-last.blue<40;case 'ccc_top':return t-last.ccc_top<topDays&&!(lT&&LD[t])&&!(TR&&TR[t]);default:return t-last[id]<r[id].days;}};
  const val=id=>deep&&id==='ccc_above'&&sg[t]===1?x.deep:r[id].value;
  const rawExp=id=>{if(id===null)return B;if(stack!==null&&(id==='ccc_top'||id===cred))return stack;
    switch(id){case 'red':case 'red_ad':case 'yellow':case 'gfsi_top':return 0;case 'triangle':case 'gfsi':case 'ccc_bot':return r[id].value;case 'blue':return r.blue.value*Math.min(1,blueN/bs);default:return B*val(id);}};
  const fin=id=>id==='blue'||isBottom(id);
  const ruleExp=id=>{const v=rawExp(id);return gOn[t]&&id!=='yellow'&&id!=='blue'&&!isBottom(id)&&v>0?v*G[t]:v;};
  const lim=(id,v)=>fin(id)?v:Math.max(-3,Math.min(3,v));
  // 封顶：legacy 只看压力（或 GFSI 限高）；above 看高于线且 BB 确认；aboveOrStress 两者
  const capAct=id=>{const capState=x.capBy?.[id]??(fin(id)?capBot:capOrd);if(capState==='legacy')return stressBit||(capO&&!fin(id)&&sg[t]===1)||(cfg.gfsiAboveCapEnabled===true&&id==='gfsi'&&aboveBit&&!(stressLast>=last.gfsi));
    const a=aboveCap?aboveCap[t]===1:aboveBit;
    if(capState==='before')return stressBit||(a&&!(stressLast>=last[id])); // 和 GFSI 限高同样的写法：信号以来还没出现过压力
    return capState==='above'?a:a||stressBit;};
  const capped=(id,v)=>{if(!capOn)return v;const cp=qOnly?capQ[t]:cap[t];if(rdy[t]&&v>cp&&v>0&&capAct(id))return release&&heal[t]?v:cp;return v;};
  const cc=cfg.blueCappedCompareEnabled===true&&capOn;
  for(t=0;t<T;t++){
    raw=sig[t];mask=raw;if(cfg.cccAboveBbConfirmEnabled&&(raw&256)&&!conf[t])mask&=~256;
    if(mask&1)last.red=t;if(mask&2)last.red_ad=t;if(mask&4)last.blue=t;if(mask&32)last.ccc_top=t;
    if(tri[t])last.triangle=t;if(gev[t])last.gfsi=t;if(top[t])last.gfsi_top=t;if(bot[t])last.ccc_bot=t;if(flat&&sg[t])last.sg=t;if(raw&128)stressLast=t;
    if(raw&4)blueN++;if(t>=40&&(sig[t-40]&4))blueN--;
    if(r.yellow){if(mask&16)locked=true;else if(locked&&((u.blueEnabled&&(mask&4))||(u.tdcEnabled&&d.tdc[t]<u.tdcThreshold)||(u.priceEnabled&&d.dd52[t]>=-u.repairPct/100)))locked=false;}
    stressBit=(raw&128)!==0;aboveBit=(mask&256)!==0;above[t]=aboveBit?1:0;qOnly=qa&&(aboveCap?aboveCap[t]===1:aboveBit);
    A.length=0;for(const id of ord)if(act(id))A.push(id);
    cred=null;let topA=false,blue=false,base=null;for(const id of A){if(id==='ccc_top')topA=true;else if(cred===null&&(id==='ccc_stress'||id==='ccc_above'))cred=id;if(id==='blue')blue=true;else if(base===null)base=id;}
    stack=topA&&cred!==null&&canStack?B*r.ccc_top.value*val(cred):null;
    let elig=true,win=null;
    if(blue){const bx=lim('blue',ruleExp('blue')),nx=lim(base,ruleExp(base)),be=cc?capped('blue',bx):bx,ne=cc?capped(base,nx):nx;elig=be+1e-12*Math.max(1,Math.abs(be),Math.abs(ne))>=ne;}
    for(const id of A)if(id!=='blue'||elig){win=id;break;}
    let des=lim(win,ruleExp(win));
    if(des===0&&hurt&&hurt.value>0&&sOff[t]&&win!=='red'&&win!=='red_ad')des=-hurt.value;
    const tl=des===0?-1:des<0?d.tN[t]:(qOnly?0:sel[t])?d.tS[t]:d.tQ[t];
    let wt=0,ox=0;if(tl>=0){wt=fin(win)?Math.abs(des)/Math.abs(lev[tl]):Math.min(1,Math.abs(des)/Math.abs(lev[tl]));ox=wt*lev[tl];}
    const e=capped(win,ox);if(e<ox-1e-12){wt*=e/ox;capd[t]=1;}
    exp[t]=e;w[t]=wt;tool[t]=tl;why[t]=win===null?-1:ORDER.indexOf(win);
    if(e>0&&win==='triangle')vs[t]=last.triangle+1;if(e>0&&win==='gfsi')gs[t]=last.gfsi+1;if(e>0&&win==='ccc_bot')gs[t]=T+last.ccc_bot+1;
  }
  return {exp,w,tool,vs,gs,why,capd,above};
}
// 合并成每天的目标权重
export function combine(tg,cfg){
  const {T,n,bil}=D,W=new Float64Array(T*n),M=tg.mem,ens=cfg.ensemble;
  if(!ens){const m=M[0];for(let t=0;t<T;t++){if(m.tool[t]>=0)W[t*n+m.tool[t]]=m.w[t];let s=0;for(let j=0;j<n;j++)if(j!==bil)s+=W[t*n+j];W[t*n+bil]=1-s;}return W;}
  const k=M.length;for(let t=0;t<T;t++){for(let j=0;j<n;j++){if(j===bil)continue;let s=0;for(const m of M)s+=m.tool[t]===j?m.w[t]:0;W[t*n+j]=ens.scale*s/k;}let s=0;for(let j=0;j<n;j++)if(j!==bil)s+=W[t*n+j];W[t*n+bil]=1-s;}
  return W;
}
export function simulate(cfg,tg,W,opt={}){
  const d=D,{T,n,bil,ret,cost,gap,dates}=d,a=dates.findIndex(x=>x>=cfg.start),b=dates.findLastIndex(x=>x<=cfg.end),fr=tg.S.K.fr,lag=opt.lag??1,band=cfg.band,cm=(cfg.costMultiplier??1)*(opt.cost??1);
  const ens=!!cfg.ensemble,M=tg.mem;
  const enters=(p,q)=>{if(ens){for(const m of M){const e=m.vs[p]?1e6+m.vs[p]:m.gs[p]?2e6+m.gs[p]:0,f=m.vs[q]?1e6+m.vs[q]:m.gs[q]?2e6+m.gs[q]:0;if(e&&e!==f)return true;}return false;}const m=M[0];return (m.vs[p]&&m.vs[p]!==m.vs[q])||(m.gs[p]&&m.gs[p]!==m.gs[q]);};
  const h=new Float64Array(n),before=new Float64Array(n),nav=new Float64Array(b-a+1);let p0=a-lag;if(p0<0)p0=0;for(let j=0;j<n;j++)h[j]=W[p0*n+j];
  let trades=0,turn=0;
  for(let t=a;t<=b;t++){
    const p=Math.max(0,t-lag),q=t>a?Math.max(0,t-1-lag):Math.max(0,a-1-lag);
    if(t>a)for(let j=0;j<n;j++){if(j===bil&&h[j]<0)h[j]-=-h[j]*fr*gap[t]/365;else if(h[j]!==0)h[j]*=1+ret[t*n+j];}
    let v=0;for(let j=0;j<n;j++)v+=h[j];
    if(!(v>0))throw new Error(dates[t]+' 净值耗尽');
    if(t>a){let mx=0,flip=false,any=false;for(let j=0;j<n;j++){before[j]=h[j]/v;const x=W[p*n+j],dl=Math.abs(x-before[j]);if(dl>mx)mx=dl;if(dl>1e-9)any=true;if((x>1e-9)!==(before[j]>1e-9))flip=true;}
      if((any&&enters(p,q))||mx>band+1e-12||flip){let c=0;const fz=before[bil]<0||W[p*n+bil]<0;for(let j=0;j<n;j++){const dl=Math.abs(W[p*n+j]-before[j]);turn+=dl/2;c+=dl*(j===bil&&fz?0:cost[t*n+j])*cm;}if(!(c<1))throw new Error('成本耗尽');v*=1-c;for(let j=0;j<n;j++)h[j]=W[p*n+j]*v;trades++;}}
    nav[t-a]=v;
  }
  return {nav,a,b,trades,turn};
}
export function stats(nav,i0,i1,a){ // nav 下标 i0..i1
  const d=D,yrs=(d.day[a+i1]-d.day[a+i0])/365.25;let m=0,k=i1-i0;for(let i=i0+1;i<=i1;i++)m+=nav[i]/nav[i-1]-1;m/=k;let v=0,pk=nav[i0],mdd=0,pd=i0,f=i0,g=i0;for(let i=i0;i<=i1;i++){if(i>i0)v+=(nav[i]/nav[i-1]-1-m)**2;if(nav[i]>pk){pk=nav[i];pd=i;}const x=nav[i]/pk-1;if(x<mdd){mdd=x;f=pd;g=i;}}
  return {cagr:(nav[i1]/nav[i0])**(1/yrs)-1,mdd,sharpe:m*252/(Math.sqrt(v/(k-1))*Math.sqrt(252)),win:[d.dates[a+f],d.dates[a+g]]};
}
export function summary(sim,split='2016-10-21'){
  const {nav,a,b}=sim,N=b-a,d=D.dates;let i=0;while(d[a+i]<split)i++;let j=N;while(d[a+j]>split)j--;
  return {full:stats(nav,0,N,a),A:stats(nav,0,j,a),B:stats(nav,i,N,a)};
}
export function scaled(sim,scales){
  const {nav,a,b}=sim,{ret,n,bil,day}=D,yrs=(day[b]-day[a])/365.25;
  return scales.map(s=>{let v=1,pk=1,m=0;for(let i=1;i<nav.length;i++){v*=1+s*(nav[i]/nav[i-1]-1)+(1-s)*ret[(a+i)*n+bil];if(v>pk)pk=v;if(v/pk-1<m)m=v/pk-1;}return [v**(1/yrs)-1,m];});
}
export function go(cfg,knobs={},env={},opt={}){const tg=targets(cfg,knobs,env),W=combine(tg,cfg),s=simulate(cfg,tg,W,opt);return {...s,tg,W};}
