import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import '../public/custom-backtest.js';

const repo='chaodu211-cell/earnings-revision',C=globalThis.CustomBacktest;
const commitPattern=/^[0-9a-f]{40}$/;
const pagesSource='https://chaodu211-cell.github.io/earnings-revision/';
// 超额修正攒够 104 周才有基准；2026-12-15 上游取消向 2011-07 回填事后基准，周度数据从这一周开始。
export const REVISION_ZERO_START='2013-07-12';
const rawSource=sha=>`https://raw.githubusercontent.com/${repo}/${sha}/index.html`;

export function validateRevisionZeroAsset(asset){
  if(!commitPattern.test(asset?.commitSHA??'')||!/^[0-9a-f]{64}$/.test(asset.htmlSHA256)||
     ![pagesSource,rawSource(asset.commitSHA)].includes(asset.source)||asset.weekly?.[0]?.[0]!==REVISION_ZERO_START||
     asset.weekly.at(-1)[0]!==asset.through){
    throw new Error('盈利修正资产格式、来源或覆盖日期无效。');
  }
  const events=C.revisionZeroEvents(asset.weekly);
  if(!Array.isArray(asset.events)||events.length!==asset.events.length||events.some((date,i)=>date!==asset.events[i])){
    throw new Error('盈利修正资产的历史零点核对失败。');
  }
  return asset;
}

export function parseRevisionZero(html,commitSHA,source=rawSource(commitSHA)){
  const embedded=html.match(/^\s*const D\s*=\s*(\{[^\r\n]*\});\s*$/m);
  if(!embedded)throw new Error('盈利修正页面缺少 const D 周度数据。');
  const {weekly:rows}=JSON.parse(embedded[1]);
  if(!Array.isArray(rows)||!rows.length||rows.some(row=>!Array.isArray(row)||row.length<20)){
    throw new Error('盈利修正页面的周度数据格式无效。');
  }
  const weekly=rows.map(row=>[row[0],row[7],row[9],row[19]]);
  return validateRevisionZeroAsset({source,commitSHA,htmlSHA256:createHash('sha256').update(html).digest('hex'),
    through:weekly.at(-1)[0],weekly,events:C.revisionZeroEvents(weekly)});
}

export async function refreshRevisionZero(fetchImpl,previous){
  const head=await fetchImpl(`https://api.github.com/repos/${repo}/commits/main`,{signal:AbortSignal.timeout(15000)});
  if(!head.ok)throw new Error('盈利修正 GitHub API HTTP '+head.status);
  const {sha}=await head.json();
  if(!commitPattern.test(sha??''))throw new Error('盈利修正最新提交 SHA 无效。');
  if(previous?.commitSHA===sha)return previous;
  const response=await fetchImpl(rawSource(sha),{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('盈利修正页面 HTTP '+response.status);
  const asset=parseRevisionZero(await response.text(),sha);
  if(previous&&asset.through<previous.through)throw new Error('盈利修正周报覆盖日早于原资产。');
  if(previous){
    const history=asset.events.filter(date=>date<=previous.through);
    if(history.length!==previous.events.length||history.some((date,i)=>date!==previous.events[i])){
      throw new Error('盈利修正历史零点发生变化。');
    }
  }
  return asset;
}

export function previousReportFriday(tradingDate){
  const date=new Date(tradingDate+'T00:00:00Z');
  const daysSinceFriday=(date.getUTCDay()+2)%7||7;
  date.setUTCDate(date.getUTCDate()-daysSinceFriday);
  return date.toISOString().slice(0,10);
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [path,sha,source]=process.argv.slice(2);
  const asset=parseRevisionZero(await readFile(path,'utf8'),sha,source);
  await writeFile(new URL('../public/revision-zero.json',import.meta.url),JSON.stringify(asset)+'\n');
}
