import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planInventory} from '../src/inventory-plan.mjs';
const row=(id,quantity,expires_on)=>({id,name:'鸡蛋',quantity,unit:'个',expires_on,version:1});
const stock=[row('c',4,null),row('b',3,'2026-12-01'),row('a',2,'2026-01-01')];
const intent={action:'consume',name:'鸡蛋',quantity:4,unit:'个'};
test('FIFO includes expired batches, null last, stable date ordering',()=>{
 assert.deepEqual(planInventory([intent],stock).map(r=>[r.id,r.before,r.after]),[['a',2,null],['b',3,1]]);
 assert.equal(planInventory([{...intent,quantity:1}],[row('n',1,null),row('y',1,'9999-12-31')])[0].id,'y');
});
test('unknown name, insufficient quantity and unit mismatch are refused',()=>{
 for(const change of [{name:'鸡'},{quantity:10},{unit:'克'}]) assert.throws(()=>planInventory([{...intent,...change}],stock));
});
test('clear and delete require explicit batch selection and delete net zero',()=>{
 for(const action of ['clear','delete']){
  assert.throws(()=>planInventory([{action,name:'鸡蛋'}],stock));
  assert.throws(()=>planInventory([{action,name:'鸡蛋'}],stock,{0:['unknown']}));
  const c=planInventory([{action,name:'鸡蛋'}],stock,{0:['a','c']});
  assert.equal(c.length,2);assert.ok(c.every(r=>r.action==='delete'&&r.after===null));
 }
});
test('repeated targets merge against original snapshot in input order',()=>{
 const eat={...intent,quantity:1},discard={...eat,action:'discard'};
 const p=planInventory([eat,discard],[row('a',2,null)]);
 assert.equal(p.length,1);assert.equal(p[0].action,'delete');assert.equal(p[0].before,2);assert.equal(p[0].after,null);assert.match(p[0].summary,/丢弃 1 个/);
 assert.throws(()=>planInventory([eat,{...discard,quantity:2}],[row('a',2,null)]));
 const batches=planInventory([eat,discard],stock);
 assert.equal(batches.length,1);assert.equal(batches[0].id,'a');
 assert.equal(planInventory([intent,{...intent,action:'discard',quantity:1}],stock).length,2);
});
test('add then consume uses temporary stock and omits net zero',()=>{
 const add={name:'牛奶',quantity:2,unit:'盒'};
 assert.deepEqual(planInventory([add,{...add,action:'consume'}],[]),[]);
 const p=planInventory([add,{...add,action:'discard',quantity:1}],[]);
 assert.equal(p[0].id,null);assert.equal(p[0].before,null);assert.equal(p[0].quantity,1);assert.equal(p[0].after,1);
 assert.equal(planInventory([add,add],[])[0].quantity,4);
});
test('consume/delete then add preserves stable original id and version',()=>{
 const one=[row('a',2,null)];const add={name:'鸡蛋',quantity:2,unit:'个'};
 assert.deepEqual(planInventory([{...add,action:'consume'},add],one),[]);
 for(const first of [{...add,action:'consume'},{action:'delete',name:'鸡蛋'}]){
  const p=planInventory([first,{...add,quantity:3}],one,{0:['a']});
  assert.equal(p[0].id,'a');assert.equal(p[0].version,1);assert.equal(p[0].before,2);assert.equal(p[0].quantity,1);assert.equal(p[0].after,3);
 }
 assert.throws(()=>planInventory([{...add,action:'consume'}, {...add,action:'consume'},add],one));
});
test('missing quantities and units are never inferred; integer thousandths avoid drift',()=>{
 for(const action of ['add','consume','discard'])for(const fields of [{quantity:null},{unit:null}])assert.throws(()=>planInventory([{...intent,action,...fields}],stock));
 assert.deepEqual(planInventory([{name:'鸡蛋',quantity:0.1,unit:'个'},{...intent,quantity:0.3},{name:'鸡蛋',quantity:0.2,unit:'个'}],[row('a',1,null)]),[]);
 assert.throws(()=>planInventory(Array(21).fill(intent),stock));
 assert.throws(()=>planInventory([intent],Array.from({length:101},(_,i)=>row(String(i),1,null))));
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

test('explicitly deleting an existing zero record remains a deletion',()=>{
 const zero=[row('z',0,null)];
 const p=planInventory([{action:'delete',name:'鸡蛋'}],zero,{0:['z']});
 assert.equal(p.length,1);assert.equal(p[0].action,'delete');assert.equal(p[0].before,0);
 const restored=planInventory([{action:'delete',name:'鸡蛋'},{name:'鸡蛋',quantity:1,unit:'个'}],zero,{0:['z']});
 assert.equal(restored[0].action,'add');assert.equal(restored[0].id,'z');assert.equal(restored[0].quantity,1);
});

test('full inventory replacement applies net deletions before insertions',()=>{
 const full=Array.from({length:100},(_,i)=>({id:`id-${i}`,name:`食材${i}`,quantity:1,unit:'个',expires_on:null,version:1}));
 const changes=planInventory([{action:'add',name:'新食材',quantity:1,unit:'个'},{action:'consume',name:'食材0',quantity:1,unit:'个'}],full);
 assert.equal(changes[0].action,'delete');assert.equal(changes[1].action,'add');
 assert.throws(()=>planInventory([{action:'add',name:'新食材',quantity:1,unit:'个'}],full));
});

test('single-batch clear/delete resolves without redundant selection; multiple batches still require choice',()=>{
 const potato={id:'potato',name:'土豆',quantity:3,unit:'个',expires_on:null,version:4};
 for(const action of ['clear','delete']){
  const result=planInventory([{action,name:'土豆',quantity:null,unit:null}], [potato]);
  assert.equal(result.length,1);assert.equal(result[0].action,'delete');assert.equal(result[0].before,3);assert.equal(result[0].after,null);assert.equal(result[0].version,4);
  assert.throws(()=>planInventory([{action,name:'土豆'}],[potato,{...potato,id:'other',expires_on:'2026-12-31'}]));
 }
});

test('absolute remaining quantity is idempotent and keeps ordered increases distinct',()=>{
 const s=[row('a',4,null)];const set={action:'set',name:'鸡蛋',quantity:2,unit:'个'};
 assert.equal(planInventory([set],s)[0].after,2);
 assert.deepEqual(planInventory([set],[row('a',2,null)]),[]);
 assert.equal(planInventory([set,{...set,action:'add'}],s).length,0);
 assert.equal(planInventory([{...set,action:'add'},set],s)[0].after,2);
 assert.equal(planInventory([{...set,quantity:6}],s)[0].quantity,2);
 assert.equal(planInventory([{...set,quantity:0}],s)[0].action,'delete');
 assert.equal(planInventory([{...set,quantity:.5}],[])[0].after,.5);
 assert.deepEqual(planInventory([{...set,quantity:0}],[]),[]);
});
test('remaining amount refuses guessed ratios, units and ambiguous batches',()=>{
 const set={action:'set',name:'鸡蛋',quantity:2,unit:'个'};
 for(const change of [{quantity:null},{quantity:-1},{quantity:.0001},{unit:null},{unit:'盒'}])assert.throws(()=>planInventory([{...set,...change}],stock));
 assert.throws(()=>planInventory([set],stock),/多个批次/);
 assert.throws(()=>planInventory([set],stock,{0:['a','b']}),/多个批次/);
 assert.equal(planInventory([set],stock,{0:['c']})[0].id,'c');
 assert.throws(()=>planInventory([{...set,action:'review'}],stock),/鸡蛋.*确认/);
});

test('remaining errors describe missing fields without inventing half in the original text',()=>{
 const set={action:'set',name:'蒸山药',quantity:null,unit:null};
 for(const [value,expected] of [[set,/缺少剩余数量和单位/],[{...set,unit:'碗'},/缺少剩余数量，/],[{...set,quantity:1},/缺少单位/],[{...set,quantity:-1,unit:'碗'},/数量无效/]]){
  try{planInventory([value],[]);assert.fail();}catch(e){assert.match(e.message,expected);assert.doesNotMatch(e.message,/一半/);assert.equal(e.intentIndex,0);}
 }
 assert.equal(planInventory([{...set,quantity:1,unit:'碗'}],[])[0].after,1);
});
