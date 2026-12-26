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
  if(asset.season!==undefined)C.seasonRows(asset.season);
  return asset;
}

export function parseRevisionZero(html,commitSHA,source=rawSource(commitSHA)){
  const embedded=html.match(/^\s*const D\s*=\s*(\{[^\r\n]*\});\s*$/m);
  if(!embedded)throw new Error('盈利修正页面缺少 const D 周度数据。');
  const {weekly:rows,season}=JSON.parse(embedded[1]);
  if(!Array.isArray(rows)||!rows.length||rows.some(row=>!Array.isArray(row)||row.length<20)){
    throw new Error('盈利修正页面的周度数据格式无效。');
  }
  const weekly=rows.map(row=>[row[0],row[7],row[9],row[19]]);
  return validateRevisionZeroAsset({source,commitSHA,htmlSHA256:createHash('sha256').update(html).digest('hex'),
    through:weekly.at(-1)[0],weekly,events:C.revisionZeroEvents(weekly),...(season?{season:{rows:season.rows}}:{})});
}

/** 财报季灯每个月一经公布就不再改：同一个月的亮灭和上次不同，说明上游数据或算法变了，要人工核对。 */
function keepSeason(asset,previous){
  if(!previous?.season)return asset;
  if(!asset.season)return {...asset,season:previous.season};   // 旧版页面没有这一块，沿用上次的
  const now=new Map(asset.season.rows.map(([month,on])=>[month,on]));
  const changed=previous.season.rows.filter(([month,on])=>now.get(month)!==on).map(([month])=>month);
  if(changed.length)throw new Error('财报季灯的历史读数发生变化：'+changed.slice(0,3).join('、')+'。');
  return asset;
}

export async function refreshRevisionZero(fetchImpl,previous){
  // 页面只发布在 Pages 上（不进 git）；构建它的提交取自同目录 status.json 的 sha。
  // 同一提交的定时运行也会带进新周报，所以按页面内容的哈希判断是否更新。
  const bust=`?t=${Date.now()}`;
  const status=await fetchImpl(pagesSource+'status.json'+bust,{signal:AbortSignal.timeout(15000)});
  if(!status.ok)throw new Error('盈利修正 status.json HTTP '+status.status);
  const {sha}=await status.json();
  if(!commitPattern.test(sha??''))throw new Error('盈利修正页面提交 SHA 无效。');
  const response=await fetchImpl(pagesSource+bust,{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('盈利修正页面 HTTP '+response.status);
  const html=await response.text();
  if(previous?.htmlSHA256===createHash('sha256').update(html).digest('hex'))return previous;
  const asset=parseRevisionZero(html,sha,pagesSource);
  if(previous&&asset.through<previous.through)throw new Error('盈利修正周报覆盖日早于原资产。');
  if(previous){
    const history=asset.events.filter(date=>date<=previous.through);
    if(history.length!==previous.events.length||history.some((date,i)=>date!==previous.events[i])){
      throw new Error('盈利修正历史零点发生变化。');
    }
  }
  return keepSeason(asset,previous);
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
