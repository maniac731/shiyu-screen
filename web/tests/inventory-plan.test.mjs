import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planInventory} from '../src/inventory-plan.mjs';
const row=(id,quantity,expires_on)=>({id,name:'鸡蛋',quantity,unit:'个',expires_on,version:1});
const stock=[row('c',4,null),row('b',3,'2026-12-01'),row('a',2,'2026-01-01')];
const intent={action:'consume',name:'鸡蛋',quantity:4,unit:'个'};
test('FIFO includes expired batches, null last, stable date ordering',()=>{
 assert.deepEqual(planInventory([intent],stock).map(r=>[r.id,r.before,r.after]),[['a',2,0],['b',3,1]]);
 assert.equal(planInventory([{...intent,quantity:1}],[row('n',1,null),row('y',1,'9999-12-31')])[0].id,'y');
});
test('unknown name, insufficient quantity and unit mismatch are refused',()=>{
 for(const change of [{name:'鸡'},{quantity:10},{unit:'克'}]) assert.throws(()=>planInventory([{...intent,...change}],stock));
});
test('clear and delete require explicit batch selection, retain zero vs physical delete',()=>{
 for(const action of ['clear','delete']){
  assert.throws(()=>planInventory([{action,name:'鸡蛋'}],stock));
  assert.throws(()=>planInventory([{action,name:'鸡蛋'}],stock,{0:['unknown']}));
  const c=planInventory([{action,name:'鸡蛋'}],stock,{0:['a','c']});
  assert.equal(c.length,2);assert.equal(c[0].after,action==='clear'?0:null);
  assert.throws(()=>planInventory([{action,name:'鸡蛋'}],[stock[0]]));
 }
});
test('repeated targets rejected rather than overwriting, separate batches allowed',()=>{
 assert.throws(()=>planInventory([intent,intent],stock));
 assert.throws(()=>planInventory([{name:'牛奶',quantity:2,unit:'盒'},{name:'牛奶',quantity:1,unit:'盒'}],[]));
 assert.equal(planInventory([{...intent,expires_on:'2026-01-01',quantity:1},{...intent,expires_on:'2026-12-01',quantity:1}],stock).length,2);
});
test('snapshot versions are captured; replanning never mutates original preview',()=>{
 const p=planInventory([intent],stock);const newer=stock.map(r=>({...r,version:2}));
 assert.equal(p[0].version,1);assert.equal(planInventory([intent],newer)[0].version,2);
 assert.equal(stock[2].quantity,2);
});
test('addition snapshot and upper quantity limit',()=>{
 const p=planInventory([{name:'鸡蛋',quantity:2,unit:'个',expires_on:null}],stock);
 assert.equal(p[0].before,4);assert.equal(p[0].after,6);
 assert.throws(()=>planInventory([{name:'鸡蛋',quantity:999999,unit:'个'}],stock));
});
