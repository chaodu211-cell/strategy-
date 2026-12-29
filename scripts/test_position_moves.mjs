import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const page={window:{}};vm.runInNewContext(readFileSync(new URL('../public/position-explain.js',import.meta.url),'utf8'),page);
const {move,moveShape,MOVES}=page.window.PositionExplain;
const at=(weights,rebalanced=true)=>({nav:1,weights,rebalanced}),go=(a,b)=>{const m=move(at(b),at(a));return `${m.kind}:${m.label}`;};
const cash={BIL:1},long=w=>({TQQQ:w,BIL:1-w}),short=w=>({SQQQ:w,BIL:1-w});
assert.equal(go(cash,long(.3)),'add:加仓');
assert.equal(go(long(.3),long(1.3)),'add:加仓');
assert.equal(go(long(.6),long(.3)),'reduce:减仓');
assert.equal(go(long(.6),cash),'flat:清仓');
assert.equal(go(long(.6),{TQQQ:0,BIL:1}),'flat:清仓');
// 空头按仓位大小判断；多空反转不算加减仓。
assert.equal(go(cash,short(.3)),'add:加仓（空头）');
assert.equal(go(short(.3),cash),'flat:清仓（空头）');
assert.equal(go(short(.3),long(.2)),'swap:空翻多');
assert.equal(go(long(.2),short(.3)),'swap:多翻空');
assert.equal(go({SOXL:.3,BIL:.7},long(.3)),'swap:换标的');
assert.equal(go({SOXL:.3,BIL:.7},long(.6)),'add:加仓（换标的）');
// 当日涨跌先计入：权重漂移到目标之上再调回是减仓，尽管前一日收盘权重低于目标。
assert.equal(move({nav:1.12,weights:long(.42),rebalanced:true},at(long(.4))).kind,'reduce');
assert.equal(move(at(long(.3),false),at(cash)),null);
assert.equal(move(at(long(.3)),undefined),null);
assert.equal(new Set(Object.keys(MOVES).map(k=>moveShape(k,8,8))).size,4);
console.log(JSON.stringify({addReduceFlat:true,shortsAndReversals:true,driftBeforeTrade:true}));
