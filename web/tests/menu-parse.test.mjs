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
