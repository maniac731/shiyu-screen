const bytes = s => new TextEncoder().encode(s).length;
const plain = (s, max, size) => typeof s === 'string' && s === s.trim() && [...s].length >= 1 && [...s].length <= max && bytes(s) <= size && !/[\u0000-\u001f\u007f-\u009f]/u.test(s);
export function validDate(s) {
 if (typeof s !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) || s.startsWith('0000')) return false;
 const d = new Date(s+'T00:00:00Z'); return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === s;
}
export function validateInput(body) {
 if (!body || typeof body !== 'object' || (typeof body.text !== 'string' || !body.text.trim() || [...body.text.trim()].length>2000 || bytes(body.text)>8000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(body.text)) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.household_id ?? '')) throw Error('invalid input');
 return {text:body.text.trim(),household_id:body.household_id};
}
export function validateOutput(raw, today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())) {
 if(typeof raw !== 'string' || bytes(raw)>48000) throw Error('invalid output');
 const b=JSON.parse(raw);
 if(!b || !Array.isArray(b.dishes) || b.dishes.length<1 || b.dishes.length>20 || typeof b.notes!=='string' || [...b.notes].length>500) throw Error('invalid dishes');
 const seen=new Set();
 const dishes=b.dishes.map(d=>{
  if(!d || !plain(d.name,60,180) || !Array.isArray(d.ingredients) || d.ingredients.length>30 || !d.ingredients.every(s=>plain(s,40,120)) || !Array.isArray(d.ingredient_defaults) || d.ingredient_defaults.length!==d.ingredients.length || !d.ingredient_defaults.every((x,i)=>x && x.name===d.ingredients[i] && (x.quantity===null || (typeof x.quantity==='number' && Number.isFinite(x.quantity) && x.quantity>0 && x.quantity<=100000)) && (x.unit===null || plain(x.unit,10,40))) || new Set(d.ingredients.map(s=>s.toLowerCase())).size!==d.ingredients.length || typeof d.notes!=='string' || [...d.notes].length>500)throw Error('invalid dish');
  const key=d.name.toLowerCase(); if(seen.has(key))throw Error('duplicate dish');seen.add(key);
  return {name:d.name,ingredients:d.ingredients,ingredient_defaults:d.ingredient_defaults,notes:d.notes};
 });
 if(b.cooked_on!==null && (!validDate(b.cooked_on) || b.cooked_on<'1900-01-01' || b.cooked_on>'2100-12-31'))throw Error('invalid date');
 return {protocol:'menu-text-v2',cooked_on:b.cooked_on>today?null:b.cooked_on,dishes,notes:b.notes};
}
export async function readBounded(response,max) {
 if(!response.body) throw Error('empty body');
 const reader=response.body.getReader();let size=0;const chunks=[];
 try { while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('body too large');chunks.push(value);} }
 finally {await reader.cancel().catch(()=>{});}
 const all=new Uint8Array(size);let i=0;for(const c of chunks){all.set(c,i);i+=c.length;}
 return new TextDecoder('utf-8',{fatal:true}).decode(all);
}
