// One-off, audited replacement of the registered custom strategy's pending target after an engine
// rule change, so the change applies from the next close instead of a signal day later.
//
//   node scripts/requeue-pending.mjs --reason '...' [--dry-run]
//
// queueTargets never replaces a pending target with one for the same signal day. This script
// recomputes that signal day with the current engine and inputs (lib/registered-target.js), and if the
// weights differ, queues it as observed now. The previous target is kept under `requeued`.
// Already recorded closes are not touched.
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {publicLedger} from '../lib/forward-ledger.js';
import {registeredTargets} from '../lib/registered-target.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const read=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=async(p,value)=>{const full=resolve(root,p);await mkdir(dirname(full),{recursive:true});await writeFile(full+'.tmp',JSON.stringify(value));await rename(full+'.tmp',full);};
const argv=process.argv.slice(2),reason=argv[argv.indexOf('--reason')+1],dry=argv.includes('--dry-run');
if(!argv.includes('--reason')||!reason)throw new Error('缺少参数 --reason');

const config=await read('tracking/config.json');
const state=await read('tracking/state.json');
if(state.configHash!==hash(config))throw new Error('跟踪参数与账本不一致');
const strategy=state.strategies.find(s=>s.id===config.customId&&!s.archivedAt);
const pending=strategy?.pending;
if(!pending)throw new Error('没有待执行目标');
if(pending.signalDate<=(strategy.applied?.signalDate??''))throw new Error('待执行目标已成交');
const targetAt=await registeredTargets(root,config,state);
const fresh=targetAt(pending.signalDate);
const same=[...new Set([...Object.keys(fresh.weights),...Object.keys(pending.weights)])].every(s=>Math.abs((fresh.weights[s]||0)-(pending.weights[s]||0))<1e-9);
const observedAt=new Date().toISOString();
const {requeued:_,...previous}=pending;
console.log(JSON.stringify({strategy:strategy.id,signalDate:pending.signalDate,changed:!same,
  before:{weights:pending.weights,state:pending.state,observedAt:pending.observedAt},
  after:{weights:fresh.weights,state:fresh.state,observedAt}},null,1));
if(same){console.log('目标未变，不改账本。');process.exit(0);}
strategy.pending={...fresh,observedAt,requeued:{reason,at:observedAt,previous}};
if(!dry){
  const validation=(await read('public/forward.json').catch(()=>null))?.validation;
  await save('tracking/state.json',state);
  await save('public/forward.json',{...publicLedger(state,state.lastCheck),...(validation?{validation}:{})});
}
