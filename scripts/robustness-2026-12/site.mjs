// 读网站自己的引擎（public/custom-backtest.js）和它的数据文件，供几个 .mjs 共用。目录约定同 paths.py。
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = process.env.EXETER_REPO ?? path.resolve(here, '../..');
export const WORK = path.join(process.env.EXETER_ROB ?? path.resolve(REPO, '../exeter-rob'), 'work');

export const engineSource = await readFile(path.join(REPO, 'public/custom-backtest.js'), 'utf8');
export function loadEngine(source = engineSource) {
  vm.runInThisContext(source);
  return globalThis.CustomBacktest;
}

const json = async name => JSON.parse(await readFile(path.join(REPO, name), 'utf8'));
// 冻结面板只以压缩包形式入库
export const panel = JSON.parse(gunzipSync(await readFile(path.join(REPO, 'seed-assets/public__custom-inputs.json.gz'))));
export const live = await json('public/daily-live.json');
export const vix = live.vixTermRelease ?? await json('public/vix-term-release.json');
export const config = (await json('tracking/config.json')).custom;
export const state = await json('tracking/state.json');
export const bb = await json('public/bb-oas.json');
export const rz = await json('public/revision-zero.json');
const rates = await json('public/dgs30.json');
const gfsi = await json('public/gfsi-signals.json');
const breadth = await json('public/breadth-signals.json');

/** 冻结面板 + 实盘追加行 → 引擎输入；withLive=false 只用冻结面板 */
export const inputs = (C, cfg, withLive = true) =>
  C.extendInputs(panel, withLive ? live.customHistory : null, rates, vix, cfg, gfsi, bb, rz, breadth);
