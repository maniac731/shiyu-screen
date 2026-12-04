import test from 'node:test';import assert from 'node:assert/strict';
import {kitchenIntents,recipeIngredients} from '../src/kitchen-plan.mjs';import{planInventory}from'../src/inventory-plan.mjs';
const egg={id:'e',name:'鸡蛋',quantity:6,unit:'个',version:1,expires_on:null};
const use=(quantity=2)=>({name:'鸡蛋',quantity,unit:'个',selected:true});
test('explicit use overrides recipe once; discard remains additional',()=>{
 const items=[{action:'consume',name:'鸡蛋',quantity:1,unit:'个',covers_recipe:true}];let r=kitchenIntents(items,[use()]);assert.equal(r.intents.length,1);assert.deepEqual(r.skipped,['鸡蛋']);assert.equal(planInventory(r.intents,[egg])[0].after,5);
 r=kitchenIntents([{action:'discard',name:'鸡蛋',quantity:1,unit:'个'}],[use()]);assert.equal(planInventory(r.intents,[egg])[0].after,3);
});
test('purchase and cooking net together; multiple dishes sum defaults',()=>{const r=kitchenIntents([{action:'add',name:'鸡蛋',quantity:6,unit:'个'}],[use(),use(1)]);assert.equal(r.intents[1].quantity,3);assert.equal(planInventory(r.intents,[egg])[0].after,9);});
test('clear overrides default, deselection remains respected, missing unit blocks',()=>{assert.equal(kitchenIntents([{action:'clear',name:'鸡蛋',covers_recipe:true}],[use()]).intents.length,1);assert.equal(kitchenIntents([],[{...use(),selected:false}]).intents.length,0);assert.throws(()=>kitchenIntents([],[{...use(),unit:null}]));});
test('explicit dish ingredient quantity overrides stored default without mutation',()=>{const original=[{name:'鸡蛋',quantity:2,unit:'个'}];const result=recipeIngredients(original,[{name:'鸡蛋',quantity:3,unit:null},{name:'葱',quantity:null,unit:null}]);assert.equal(result[0].quantity,3);assert.equal(result[0].unit,'个');assert.equal(original[0].quantity,2);assert.equal(result.length,2);});

test('independent consumption adds to recipe rather than silently replacing it',()=>{const r=kitchenIntents([{action:'consume',name:'鸡蛋',quantity:2,unit:'个'}],[use(2)]);assert.equal(planInventory(r.intents,[egg])[0].after,2);assert.deepEqual(r.skipped,[]);});
