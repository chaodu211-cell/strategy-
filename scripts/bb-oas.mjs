import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const repo='chaodu211-cell/ccc-spread',series='BAMLH0A1HYBB',first='2005-10-24';
const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function validateBbAsset(asset){
  const observations=Object.entries(asset?.observations??{});
  if(asset?.series!==series||asset.sourceRepo!==repo||!/^[0-9a-f]{40}$/.test(asset.commitSHA)||
     !/^[0-9a-f]{64}$/.test(asset.csvSHA256)||observations[0]?.[0]!==first||observations.at(-1)?.[0]!==asset.through||
     !observations.every(([date,value],i)=>validDate(date)&&Number.isFinite(value)&&(i===0||date>observations[i-1][0]))){
    throw new Error('BB 利差资产格式、来源或覆盖日期无效。');
  }
  return asset;
}
export function parseBbOas(csv,commitSHA){
  const [header,...rows]=csv.trimEnd().split(/\r?\n/);
  if(header!=='date,bb_oas_pct')throw new Error('BB 利差 CSV 列名无效。');
  const observations={};
  let through='';
  for(const row of rows){
    const fields=row.split(','),[date,raw]=fields;
    if(fields.length!==2||date<=through||!raw.trim()||!Number.isFinite(Number(raw)))throw new Error('BB 利差 CSV 读数无效 '+date);
    observations[date]=Number(raw);
    through=date;
  }
  return validateBbAsset({series,sourceRepo:repo,commitSHA,csvSHA256:createHash('sha256').update(csv).digest('hex'),through,observations});
}
export async function refreshBbOas(fetchImpl,credit,previous){
  const sha=credit?.source?.commitSHA;
  if(!credit?.verified||!/^[0-9a-f]{40}$/.test(sha??''))throw new Error('缺少 CCC 原始数据的已核验提交。');
  if(previous?.commitSHA===sha)return previous;
  const response=await fetchImpl('https://raw.githubusercontent.com/'+repo+'/'+sha+'/data/bb_oas.csv',{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('BB 利差 CSV HTTP '+response.status);
  const asset=parseBbOas(await response.text(),sha);
  if(previous&&asset.through<previous.through)throw new Error('BB 利差覆盖日早于原资产。');
  return asset;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [path,sha]=process.argv.slice(2);
  const asset=parseBbOas(await readFile(path,'utf8'),sha);
  await writeFile(new URL('../public/bb-oas.json',import.meta.url),JSON.stringify(asset)+'\n');
}
