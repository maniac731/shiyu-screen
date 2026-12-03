import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateInput,validateOutput,validDate,readBounded} from '../../supabase/functions/inventory-parse/rules.mjs';
const home='11111111-1111-4111-8111-111111111111';
test('bounded input and household',()=>{
 assert.equal(validateInput({text:'鸡蛋 6 个\n牛奶 2 盒\t明天到期',household_id:home}).text.includes('\n'),true);
 assert.equal(validateInput({text:'鸡蛋',household_id:home}).text,'鸡蛋');
 for(const text of ['','啊'.repeat(2001),'a\u0000b']) assert.throws(()=>validateInput({text,household_id:home}));
 assert.throws(()=>validateInput({text:'鸡蛋',household_id:'x'}));
});
test('null and absent fields require confirmation',()=>{
 assert.deepEqual(validateOutput('{"items":[{"name":"鸡蛋"}]}').items,[{action:'add',name:'鸡蛋',quantity:null,unit:null,expires_on:null}]);
});
test('strict quantities calendar UTF8 and response limits',()=>{
 assert.equal(validDate('2028-02-29'),true);assert.equal(validDate('2026-02-29'),false);
 const base={name:'鸡蛋',quantity:2,unit:'个',expires_on:null};
 for(const bad of [{quantity:'2'},{quantity:0},{quantity:1.1234},{expires_on:'2026-02-30'},{name:'🍅'.repeat(40)},{unit:'a\n'}]) assert.throws(()=>validateOutput(JSON.stringify({items:[{...base,...bad}]})));
 for(const raw of [' '.repeat(16001),'{"items":',JSON.stringify({items:[]}),JSON.stringify({items:Array(21).fill(base)})]) assert.throws(()=>validateOutput(raw));
});
test('stream limit enforced without trusting content length',async()=>{
 await assert.rejects(()=>readBounded(new Response('abcdef'),5));
 assert.equal(await readBounded(new Response('鸡蛋'),6),'鸡蛋');
});

test('action allowlist, legacy add and nonwriting intents',()=>{
 for(const action of ['add','consume','discard','clear','delete']) assert.equal(validateOutput(JSON.stringify({items:[{name:'鸡蛋',action}]})).items[0].action,action);
 assert.throws(()=>validateOutput(JSON.stringify({items:[{name:'鸡蛋',action:'set_remaining'}]})));
});

test('explicit discarded quantities survive validation in original order',()=>{
 const items=[{action:'consume',name:'芒果',quantity:1,unit:'个'},{action:'discard',name:'芒果',quantity:1,unit:'个'}];
 assert.deepEqual(validateOutput(JSON.stringify({items})).items.map(({action,quantity})=>[action,quantity]),[['consume',1],['discard',1]]);
});
