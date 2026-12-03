// Pure planner: AI never receives inventory and never chooses record IDs.
export function planInventory(intents, snapshot, selections = {}) {
 if (!Array.isArray(intents) || intents.length < 1 || intents.length > 20 || snapshot.length > 100) throw Error('一次最多 20 条操作、100 个批次。');
 const changes = [], used = new Set();
 const key = s => String(s ?? '').trim().toLowerCase();
 for (const [index, intent] of intents.entries()) {
  const action = intent.action ?? 'add', name = String(intent.name ?? '').trim();
  if (!['add','consume','clear','delete'].includes(action) || !name) throw Error('请核对操作和食材名称。');
  const qty = Number(intent.quantity), unit = String(intent.unit ?? '').trim();
  if (['add','consume'].includes(action) && (!unit || intent.quantity == null || !Number.isFinite(qty) || qty <= 0 || qty > 999999.999 || Math.abs(qty*1000-Math.round(qty*1000))>0.00001)) throw Error('请补填准确数量和单位（最多 3 位小数）。');
  let candidates = snapshot.filter(r => key(r.name) === key(name));
  if (action === 'add') {
   if (candidates.some(r=>r.unit!==unit)) throw Error(`${name}的单位与库存不同，不会自动换算。`);
   const old = candidates.find(r=>(r.expires_on??null)===(intent.expires_on??null));
   if ((old ? Number(old.quantity) : 0) + qty > 999999.999) throw Error('累加后数量超过上限。');
   const target = old?.id ?? `new:${key(name)}:${intent.expires_on??''}`;
   if(used.has(target)) throw Error('同一计划重复涉及一个批次，请拆分操作。'); used.add(target);
   changes.push({action,name,quantity:qty,unit,expires_on:intent.expires_on??null,id:old?.id??null,version:old?.version??null,before:old?Number(old.quantity):null,after:Math.round(((old?Number(old.quantity):0)+qty)*1000)/1000}); continue;
  }
  if (!candidates.length) throw Error(`没有找到「${name}」，请使用库存中的准确名称。`);
  if (unit && candidates.some(r=>r.unit!==unit)) throw Error(`${name}的单位与库存不同，不会自动换算。`);
  if(intent.expires_on) candidates=candidates.filter(r=>r.expires_on===intent.expires_on);
  if (!candidates.length) throw Error(`${name}没有这个到期日的批次。`);
  if (action==='clear'||action==='delete') {
   const selected=selections[index];
   if(!Array.isArray(selected)||!selected.length) throw Error(`请明确勾选「${name}」要${action==='delete'?'永久删除':'清空'}的批次。`);
   if(selected.some(id=>!candidates.some(r=>r.id===id))) throw Error('选择的批次已变化，请重新预览。');
   candidates=candidates.filter(r=>selected.includes(r.id));
  } else {
   candidates=candidates.filter(r=>Number(r.quantity)>0).sort((a,b)=>(a.expires_on===null || a.expires_on===undefined ? (b.expires_on==null?0:1) : b.expires_on==null?-1:a.expires_on.localeCompare(b.expires_on))||a.id.localeCompare(b.id));
   if(candidates.reduce((sum,r)=>sum+Math.round(Number(r.quantity)*1000),0)<Math.round(qty*1000)) throw Error(`${name}库存不足，不会超额扣减。`);
  }
  let remaining=Math.round(qty*1000);
  for(const row of candidates){
   if(action==='consume'&&remaining===0) break;
   if(used.has(row.id)) throw Error('同一计划重复涉及一个批次，请拆分操作。'); used.add(row.id);
   const before=Number(row.quantity),take=action==='consume'?Math.min(Math.round(before*1000),remaining):0;
   changes.push({action,id:row.id,version:row.version,name:row.name,unit:row.unit,expires_on:row.expires_on??null,before,after:action==='delete'?null:action==='clear'?0:(Math.round(before*1000)-take)/1000});
   remaining-=take;
  }
 }
 if(changes.length>100) throw Error('一次最多修改 100 个批次。');
 return changes;
}
