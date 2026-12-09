import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseQuantity,formatQuantity} from '../src/quantity.mjs';
import {planInventory} from '../src/inventory-plan.mjs';
test('fraction editing roundtrips without changing stored numeric quantities',()=>{
 for(const n of [0,.125,.25,.375,.5,.625,.75,.875,1,1.5,2.75,.001,12.345,999999.999])assert.equal(parseQuantity(formatQuantity(n)),n);
 assert.equal(formatQuantity(.5),'1/2');assert.equal(formatQuantity(2.5),'2 1/2');assert.equal(formatQuantity('2.000'),'2');
});
test('quantity input refuses unsafe or imprecise values rather than silently rounding',()=>{
 for(const s of ['1/0','1/3','abc','-1','1e3','0.0001','1000000','1/2/3'])assert.ok(Number.isNaN(parseQuantity(s)),s);
 assert.equal(parseQuantity(''),null);assert.equal(parseQuantity(' 1 / 2 '),.5);
});
test('planner identifies the blocking intent and reports both conflicting units',()=>{
 const stock=[{id:'a',name:'鸡蛋',quantity:2,unit:'盒',version:1,expires_on:null}];
 try{planInventory([{action:'add',name:'土豆',quantity:1,unit:'个'},{action:'consume',name:'鸡蛋',quantity:1,unit:'个'}],stock);assert.fail();}catch(e){assert.equal(e.intentIndex,1);assert.match(e.message,/鸡蛋.*个.*盒/);}
 assert.throws(()=>planInventory([{action:'add',name:'土豆',quantity:null,unit:'个'}],stock),/土豆.*数量/);
 const result=planInventory([{action:'add',name:'土豆',quantity:parseQuantity('1/2'),unit:'个'}],[]);assert.equal(result[0].after,.5);
});
