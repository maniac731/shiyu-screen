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
export function validateOutput(raw) {
 if(typeof raw !== 'string' || bytes(raw)>16000) throw Error('invalid output');
 const b=JSON.parse(raw);
 if(!b || !Array.isArray(b.items) || b.items.length<1 || b.items.length>20) throw Error('invalid items');
 const items=b.items.map(r=>{
  if(!r || !plain(r.name,40,120)) throw Error('invalid name');
  const action=r.action ?? 'add';
  if(!['add','consume','discard','clear','delete'].includes(action)) throw Error('invalid action');
  const quantity=r.quantity ?? null,unit=r.unit ?? null,expires_on=r.expires_on ?? null;
  if(quantity!==null && (typeof quantity!=='number' || !Number.isFinite(quantity) || quantity<=0 || quantity>999999.999 || Math.abs(quantity*1000-Math.round(quantity*1000))>0.00001)) throw Error('invalid quantity');
  if(unit!==null && !plain(unit,8,24)) throw Error('invalid unit');
  if(expires_on!==null && !validDate(expires_on)) throw Error('invalid date');
  return {action,name:r.name,quantity,unit,expires_on};
 });
 return {items,notice:'请逐条核对；未明确的数量、单位或日期留空，请补填数量和单位后确认。AI 可能理解错误。'};
}
export async function readBounded(response,max) {
 if(!response.body) throw Error('empty body');
 const reader=response.body.getReader();let size=0;const chunks=[];
 try { while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('body too large');chunks.push(value);} }
 finally {await reader.cancel().catch(()=>{});}
 const all=new Uint8Array(size);let i=0;for(const c of chunks){all.set(c,i);i+=c.length;}
 return new TextDecoder('utf-8',{fatal:true}).decode(all);
}
