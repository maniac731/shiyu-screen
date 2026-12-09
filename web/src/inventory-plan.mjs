// Pure planner: ordered intents are simulated locally; only net changes reach the RPC.
export function planInventory(intents, snapshot, selections = {}) {
 if (!Array.isArray(intents) || !Array.isArray(snapshot) || intents.length < 1 || intents.length > 20 || snapshot.length > 100) throw Error('一次最多 20 条操作、100 个批次。');
 const key = s => String(s ?? '').trim().toLowerCase();
 const milli = n => Math.round(Number(n)*1000);
 const rows = snapshot.map(r=>({...r,original:r,amount:milli(r.quantity),reasons:[],touched:false}));
 const compare=(a,b)=>(a.expires_on==null?(b.expires_on==null?0:1):b.expires_on==null?-1:a.expires_on.localeCompare(b.expires_on))||a.id.localeCompare(b.id);
 for (const [index,intent] of intents.entries()) {
  try {
  const action=intent.action??'add',name=String(intent.name??'').trim(),unit=String(intent.unit??'').trim(),qty=Number(intent.quantity);
  if(!['add','consume','discard','clear','delete','set','review'].includes(action)||!name) throw Error('请核对操作和食材名称。');
  if(action==='review')throw Error(`「${name}」需要确认是增加、消耗还是校正剩余数量，请展开“修改此项”选择。`);
  if(action==='set'){
   if(intent.quantity==null&&!unit)throw Error(`「${name}」缺少剩余数量和单位，请展开“修改此项”补填。`);
   if(intent.quantity==null)throw Error(`「${name}」缺少剩余数量，请展开“修改此项”补填。`);
   if(!Number.isFinite(qty)||qty<0||qty>999999.999||Math.abs(qty*1000-milli(qty))>0.00001)throw Error(`「${name}」剩余数量无效，请填写非负数字或可精确保存的分数。`);
   if(!unit)throw Error(`「${name}」缺少单位，请展开“修改此项”补填。`);
  }
  if(['add','consume','discard'].includes(action)&&(!unit||intent.quantity==null||!Number.isFinite(qty)||qty<=0||qty>999999.999||Math.abs(qty*1000-milli(qty))>0.00001)) throw Error(!unit?`「${name}」缺少单位，请展开“修改此项”补填。`:`「${name}」数量无效，请填写数字或可精确保存的分数，例如 1/2。`);
  let candidates=rows.filter(r=>key(r.name)===key(name));
  if(unit&&candidates.some(r=>r.unit!==unit)) throw Error(`「${name}」填写的单位是“${unit}”，库存使用“${[...new Set(candidates.map(r=>r.unit))].join("、")}”；请核对数量并统一单位，不会自动换算。`);
  if(action==='set') {
   if(intent.expires_on)candidates=candidates.filter(r=>r.expires_on===intent.expires_on);
   if(candidates.length>1){const selected=selections[index];if(!Array.isArray(selected)||selected.length!==1||!candidates.some(r=>r.id===selected[0]))throw Error(`「${name}」有多个批次，请只选择一个批次校正；不要将总余量覆盖到多个批次。`);candidates=candidates.filter(r=>r.id===selected[0]);}
   let row=candidates[0];
   if(!row){if(qty===0)continue;row={id:`new:${key(name)}:${intent.expires_on??''}`,name,unit,expires_on:intent.expires_on??null,amount:0,original:null,reasons:[],touched:false};rows.push(row);}
   row.amount=milli(qty);row.touched=true;row.explicitDelete=qty===0;row.reasons.push(`剩余校正为 ${qty} ${unit}`);continue;
  }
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
  } catch(error){error.intentIndex=index;throw error;}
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
