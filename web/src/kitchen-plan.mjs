// Explicit inventory use replaces recipe suggestions for the same ingredient.
// Discard is an additional loss and must never replace the cooking amount.
export function kitchenIntents(items, usages) {
 const key=s=>String(s??'').trim().toLowerCase();
 const overridden=new Set(items.filter(i=>i.covers_recipe===true&&['consume','clear','delete'].includes(i.action)).map(i=>key(i.name)));
 const skipped=[];const totals=new Map();
 for(const u of usages){
  if(!u.selected)continue;
  if(overridden.has(key(u.name))){if(!skipped.includes(u.name))skipped.push(u.name);continue;}
  if(u.quantity==null||!Number.isFinite(Number(u.quantity))||Number(u.quantity)<=0||!u.unit)throw Error(`请补全${u.name}的用量和单位，或取消扣减。`);
  const k=JSON.stringify([key(u.name),u.unit]);const old=totals.get(k);
  if(old)old.quantity=Math.round((old.quantity+Number(u.quantity))*1000)/1000;
  else totals.set(k,{action:'consume',name:u.name,quantity:Number(u.quantity),unit:u.unit,expires_on:null});
 }
 return {intents:[...items,...totals.values()],skipped};
}
export function recipeIngredients(known,explicit){
 const clone=x=>JSON.parse(JSON.stringify(x));
 const result=clone(known??[]),key=s=>s.trim().toLowerCase();
 for(const value of explicit??[]){const i=result.findIndex(x=>key(x.name)===key(value.name));if(i<0)result.push(clone(value));else result[i]={...result[i],...(value.quantity!==null?{quantity:value.quantity}:{}),...(value.unit!==null?{unit:value.unit}:{})};}
 return result;
}
