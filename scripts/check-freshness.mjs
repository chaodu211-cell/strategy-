// 发布以后的最后一步：到了收盘前仍有断更或更新出错，就让这次运行失败，GitHub 会发邮件。
// 晚上和清晨不判失败，那时缺最新一天是正常等待。
import {readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import '../public/market-calendar.js';
const M=globalThis.MarketCalendar,root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export function verdict(status,now=Date.now()){
  const fresh=M.check(status.coverage??{},now,status.checkedAt),problems=fresh.stale.map(x=>M.describe(x));
  if(status.status==='error'||status.status==='degraded')problems.push(...status.warnings);
  return {fail:fresh.inWindow&&problems.length>0,problems:[...new Set(problems)],signalDate:fresh.signalDate,deadline:new Date(fresh.deadline).toISOString()};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=verdict(JSON.parse(await readFile(resolve(root,'public/update-status.json'),'utf8')));
  console.log(JSON.stringify(result));
  if(result.fail){console.log('::error::'+result.problems.join('；'));process.exitCode=1;}
}
