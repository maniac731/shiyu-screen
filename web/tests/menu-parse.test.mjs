import test from 'node:test';
import assert from 'node:assert/strict';
import {validateInput,validateOutput,readBounded} from '../../supabase/functions/menu-parse/rules.mjs';
const output=(changes={})=>JSON.stringify({cooked_on:null,dishes:[{name:'番茄炒蛋',ingredients:[],ingredient_defaults:[],notes:''}],notes:'',...changes});
test('single dish name keeps ingredients empty and missing date null',()=>assert.deepEqual(validateOutput(output()),{protocol:'menu-text-v2',cooked_on:null,dishes:[{name:'番茄炒蛋',ingredients:[],ingredient_defaults:[],notes:''}],notes:''}));
test('explicit ingredients preserved; future date requires confirmation',()=>{
 assert.equal(validateOutput(output({cooked_on:'2099-01-01'}),'2026-12-03').cooked_on,null);
 assert.equal(validateOutput(output({cooked_on:'2026-12-02'}),'2026-12-03').cooked_on,'2026-12-02');
 assert.throws(()=>validateOutput(output({cooked_on:'2026-02-30'})));
});
test('bounds and malformed output rejected',()=>{
 for(const dishes of [[],Array.from({length:21},()=>({name:'菜',ingredients:[],ingredient_defaults:[],notes:''})),[{name:'菜',ingredients:[null],notes:''}],[{name:'菜',ingredients:[],ingredient_defaults:[],notes:''},{name:'菜',ingredients:[],ingredient_defaults:[],notes:''}]])assert.throws(()=>validateOutput(output({dishes})));
 assert.throws(()=>validateInput({household_id:'wrong',text:'菜'}));
 assert.throws(()=>validateInput({household_id:'e1111111-1111-4111-8111-111111111111',text:'菜'.repeat(2001)}));
});
test('bounded reader rejects oversized bodies',async()=>{await assert.rejects(readBounded(new Response('12345'),4));});

test('explicit amounts preserved and malformed amounts rejected',()=>{
 const d={name:'蒸蛋',ingredients:['鸡蛋'],ingredient_defaults:[{name:'鸡蛋',quantity:2,unit:'个'}],notes:''};
 assert.deepEqual(validateOutput(output({dishes:[d]})).dishes[0],d);
 for(const quantity of [-1,0,'2',100001])assert.throws(()=>validateOutput(output({dishes:[{...d,ingredient_defaults:[{name:'鸡蛋',quantity,unit:'个'}]}]})));
 assert.throws(()=>validateOutput(output({dishes:[{...d,ingredient_defaults:[]}]})));
});

const kitchen=(dishes=[],items=[])=>JSON.stringify({cooked_on:null,dishes,items,notes:''});
const item=(changes={})=>({action:'add',name:'鸡蛋',quantity:6,unit:'个',expires_on:null,...changes});
test('kitchen protocol supports pure inventory and dishes, preserving explicit actions',()=>{
 for(const action of ['add','consume','discard','clear','delete']){
  const r=validateOutput(kitchen([],[item({action,quantity:null,unit:null})]),'2026-12-03','kitchen-ledger-v1');
  assert.equal(r.protocol,'kitchen-ledger-v1');assert.deepEqual(r.dishes,[]);assert.equal(r.items[0].action,action);
 }
 const dish=JSON.parse(output()).dishes[0];
 assert.deepEqual(validateOutput(kitchen([dish]),'2026-12-03','kitchen-ledger-v1').items,[]);
 assert.equal(validateOutput(kitchen([dish],[item()]),'2026-12-03','kitchen-ledger-v1').dishes.length,1);
});
test('kitchen malformed items, empty output and combined limit fail closed',()=>{
 const check=raw=>validateOutput(raw,'2026-12-03','kitchen-ledger-v1');
 assert.throws(()=>check(kitchen()));
 for(const x of [item({action:'update'}),item({quantity:0}),item({quantity:'2'}),item({quantity:100001}),item({unit:' '.repeat(2)}),item({expires_on:'2026-02-30'}),item({name:'鸡蛋\n'})])assert.throws(()=>check(kitchen([],[x])));
 assert.throws(()=>check(kitchen([],Array.from({length:21},()=>item()))));
 assert.throws(()=>check(kitchen(JSON.parse(output()).dishes,Array.from({length:20},()=>item()))));
 assert.equal(check(kitchen([],Array.from({length:20},()=>item()))).items.length,20);
 assert.throws(()=>validateOutput(output(),'2026-12-03','unknown'));
});

test('inventory scope defaults independent and only explicit consumption can cover recipe',()=>{
 const check=x=>validateOutput(kitchen([],[x]),'2026-12-03','kitchen-ledger-v1').items[0];
 assert.equal(check(item()).covers_recipe,false);
 assert.equal(check(item({action:'consume'})).covers_recipe,false);
 for(const action of ['consume','clear','delete'])assert.equal(check(item({action,covers_recipe:true})).covers_recipe,true);
 for(const action of ['add','discard'])assert.throws(()=>check(item({action,covers_recipe:true})));
 for(const covers_recipe of [null,'true',1])assert.throws(()=>check(item({action:'consume',covers_recipe})));
 assert.equal(check(item({action:'discard',covers_recipe:false})).covers_recipe,false);
});
