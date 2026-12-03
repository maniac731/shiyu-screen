// Pure planner: ordered intents are simulated locally; only net changes reach the RPC.
export function planInventory(intents, snapshot, selections = {}) {
 if (!Array.isArray(intents) || !Array.isArray(snapshot) || intents.length < 1 || intents.length > 20 || snapshot.length > 100) throw Error('一次最多 20 条操作、100 个批次。');
 const key = s => String(s ?? '').trim().toLowerCase();
 const milli = n => Math.round(Number(n)*1000);
 const rows = snapshot.map(r=>({...r,original:r,amount:milli(r.quantity),reasons:[],touched:false}));
 const compare=(a,b)=>(a.expires_on==null?(b.expires_on==null?0:1):b.expires_on==null?-1:a.expires_on.localeCompare(b.expires_on))||a.id.localeCompare(b.id);
 for (const [index,intent] of intents.entries()) {
  const action=intent.action??'add',name=String(intent.name??'').trim(),unit=String(intent.unit??'').trim(),qty=Number(intent.quantity);
  if(!['add','consume','discard','clear','delete'].includes(action)||!name) throw Error('请核对操作和食材名称。');
  if(['add','consume','discard'].includes(action)&&(!unit||intent.quantity==null||!Number.isFinite(qty)||qty<=0||qty>999999.999||Math.abs(qty*1000-milli(qty))>0.00001)) throw Error('请补填准确数量和单位（最多 3 位小数）。');
  let candidates=rows.filter(r=>key(r.name)===key(name));
  if(unit&&candidates.some(r=>r.unit!==unit)) throw Error(`${name}的单位与库存不同，不会自动换算。`);
  if(action==='add') {
   const expiry=intent.expires_on??null;
   let row=candidates.find(r=>(r.expires_on??null)===expiry);
   if(!row){row={id:`new:${key(name)}:${expiry??''}`,name,unit,expires_on:expiry,amount:0,original:null,reasons:[],touched:false};rows.push(row);}
   if(row.amount+milli(qty)>999999999) throw Error('累加后数量超过上限。');
   row.amount+=milli(qty);row.explicitDelete=false;row.touched=true;row.reasons.push(`新增 ${qty} ${unit}`);
   continue;
  }
  if(!candidates.length) throw Error(`没有找到「${name}」，请使用库存中的准确名称。`);
  if(intent.expires_on)candidates=candidates.filter(r=>r.expires_on===intent.expires_on);
  if(!candidates.length) throw Error(`${name}没有这个到期日的批次。`);
  if(action==='clear'||action==='delete') {
   const requested=selections[index];
   const selected=(!requested?.length&&candidates.length===1)?[candidates[0].id]:requested;
   if(!Array.isArray(selected)||!selected.length) throw Error(`请明确勾选「${name}」要清空或删除的批次。`);
   if(selected.some(id=>!candidates.some(r=>r.id===id))) throw Error('选择的批次已变化，请重新预览。');
   for(const row of candidates.filter(r=>selected.includes(r.id))){row.reasons.push(action==='clear'?'用完 / 清空':'删除');row.amount=0;row.explicitDelete=action==='delete';row.touched=true;}
   continue;
  }
  candidates=candidates.filter(r=>r.amount>0).sort(compare);
  let remaining=milli(qty);
  if(candidates.reduce((sum,r)=>sum+r.amount,0)<remaining) throw Error(`${name}库存不足，不会超额扣减。`);
  for(const row of candidates){
   if(!remaining)break;
   const take=Math.min(row.amount,remaining);row.amount-=take;remaining-=take;row.touched=true;
   row.reasons.push(`${action==='discard'?'丢弃':'吃 / 用掉'} ${take/1000} ${row.unit}`);
  }
 }
 const changes=[];
 for(const row of [...rows].sort(compare)){
  if(!row.touched)continue;
  const old=row.original,before=old?Number(old.quantity):null,after=row.amount/1000;
  if(old?row.amount===milli(old.quantity)&&!row.explicitDelete:row.amount===0)continue;
  const change={action:!after?'delete':!old||row.amount>milli(old.quantity)?'add':'consume',id:old?.id??null,version:old?.version??null,name:old?.name??row.name,unit:row.unit,expires_on:row.expires_on??null,before,after:after||null,summary:row.reasons.join('、')};
  if(change.action==='add')change.quantity=(row.amount-(old?milli(old.quantity):0))/1000;
  changes.push(change);
 }
 if(changes.length>100)throw Error('一次最多修改 100 个批次。');
 const finalCount=snapshot.length-changes.filter(c=>c.action==='delete').length+changes.filter(c=>c.action==='add'&&c.id===null).length;
 if(finalCount>100)throw Error('最终库存超过100个批次。');
 // Release deleted slots before inserting new rows inside the atomic RPC.
 return changes.sort((a,b)=>Number(b.action==='delete')-Number(a.action==='delete'));
}
