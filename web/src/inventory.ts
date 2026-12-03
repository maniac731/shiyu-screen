import { planInventory } from './inventory-plan.mjs';
import type { SupabaseClient } from '@supabase/supabase-js';

type Item = { id: string; name: string; quantity: number; unit: string; version: number; expires_on: string | null };
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const el = document.createElement(tag); el.textContent = text; return el;
}
function button(text: string, action: () => void) {
  const el = node('button', text); el.type = 'button'; el.addEventListener('click', action); return el;
}
function errorText(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code === 'P1001') return '这条库存已被修改或删除。你的输入仍保留，请刷新核对后重新编辑。';
  if (code === 'P1002') return '已有同名食材，但单位不同。请沿用现有单位，或编辑原记录；不会自动换算。';
  if (code === 'P1003') return '首版最多保存 100 条库存记录，请先整理现有库存。';
  if (code === '23505') return '已有同名、同单位和同到期日的批次。新增时可累加，编辑不能覆盖另一批次。';
  if (code === '42501') return '当前账号已无权访问此厨房，请重新登录确认。';
  if (code === 'PGRST202' || code === '42P01') return '库存接口尚未部署，请稍后重试。';
  if (code === '22023') return '请检查名称、数量和单位；数量最多 3 位小数。';
  return '暂时无法完成操作。请重试；同一笔新增重试不会重复累加。';
}
export function mountInventory(host: HTMLElement, client: SupabaseClient, household: string, current: () => boolean) {
  let alive = true, busy = false, sequence = 0;
  let uncertainBatch = false;
  let syncLedgerControls = () => {};
  let requestPayload = '', requestId = '';
  const valid = () => alive && current();
  const notice = node('p'); notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite');
  const list = node('div'), editor = node('section'), add = node('form');
  function fields(form: HTMLElement, prefix: string, value?: Item) {
    const result: Record<string, HTMLInputElement> = {};
    for (const [key, title] of [['name', '食材名称'], ['quantity', '数量'], ['unit', '单位'], ['expires_on', '到期日期（可选）']]) {
      const input = node('input'); input.id = `${prefix}-${key}`; input.required = key !== 'expires_on';
      input.type = key === 'quantity' ? 'number' : key === 'expires_on' ? 'date' : 'text';
      if (key === 'quantity') { input.min = value ? '0' : '0.001'; input.max = '999999.999'; input.step = '0.001'; input.inputMode = 'decimal'; }
      else if (key !== 'expires_on') input.maxLength = key === 'name' ? 40 : 8;
      input.value = value ? String(value[key as keyof Item] ?? '') : key === 'quantity' ? '1' : '';
      if (key === 'unit') input.placeholder = '例如：个、克、盒';
      const label = node('label', title); label.htmlFor = input.id;
      form.append(label, input); result[key] = input;
    }
    return result;
  }
  const f = fields(add, 'inventory-add');
  function payload(inputs: Record<string, HTMLInputElement>) {
    const name = inputs.name.value.trim(), unit = inputs.unit.value.trim(), raw = inputs.quantity.value;
    const quantity = Number(raw);
    if (!name || name.length > 40 || new TextEncoder().encode(name).length > 120 || /[\u0000-\u001f\u007f]/.test(name) ||
        !unit || unit.length > 8 || new TextEncoder().encode(unit).length > 24 || /[\u0000-\u001f\u007f]/.test(unit) ||
        !/^\d+(\.\d{1,3})?$/.test(raw) || !Number.isFinite(quantity) || quantity < 0 || quantity > 999999.999) {
      throw { code: '22023' };
    }
    const expiry = inputs.expires_on.value;
    if (expiry && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(expiry)) throw { code: '22023' };
    return { p_name: name, p_quantity: quantity, p_unit: unit, p_expires_on: expiry || null };
  }
  async function run(task: () => Promise<void>) {
    if (!valid() || busy) return;
    busy = true; notice.textContent = '正在保存…';
    host.querySelectorAll<HTMLInputElement>('button,input,textarea,select').forEach(b => b.disabled = true);
    try { await task(); } catch (error) { if (valid()) notice.textContent = uncertainBatch ? '保存结果尚未确认。请重试同一笔请求；请勿刷新或换厨房再次录入。' : errorText(error); }
    finally { busy = false; if (valid()) host.querySelectorAll<HTMLInputElement>('button,input,textarea,select').forEach(b => b.disabled = uncertainBatch && !b.hasAttribute('data-batch-retry')); syncLedgerControls(); }
  }
  async function refresh(allowBusy = false) {
    if (uncertainBatch) return;
    const turn = ++sequence;
    const { data, error } = await client.from('inventory_items').select('id,name,quantity,unit,version,expires_on').eq('household_id', household).order('expires_on', { nullsFirst: false }).order('name_key');
    if (!valid() || turn !== sequence || uncertainBatch || (busy && !allowBusy)) return;
    if (error) { notice.textContent = errorText(error); return; }
    list.replaceChildren();
    const items = (data ?? []) as Item[];
    list.append(node('p', items.length ? `共 ${items.length} 条库存记录` : '厨房库存为空，添加第一种食材吧。'));
    for (const item of items) {
      const row = node('article'); row.className = 'inventory-row';
      const open=button('',()=>edit(item));open.className='inventory-entry';open.setAttribute('aria-label',`编辑${item.name}`);
      const text=node('span');text.className='entry-copy';text.append(node('strong',item.name));
      if(item.expires_on){const date=node('span',`到期 ${item.expires_on.replaceAll('-','.')}`);date.className='entry-date';text.append(date);}
      const amount=node('span');amount.className='entry-amount';amount.append(node('strong',String(Number(item.quantity))),node('span',item.unit));
      open.append(text,amount);
      const more=node('details');more.className='entry-more';
      const trigger=node('summary','···');trigger.setAttribute('aria-label',`${item.name}的更多操作`);more.append(trigger);
      const menu=node('div');menu.className='entry-menu';
      menu.append(button('编辑',()=>{more.open=false;edit(item);}),button('删除',()=>{
        if (!confirm(`确定删除「${item.name}」这条库存吗？`)) return;
        void run(async () => {
          const { error: problem } = await client.rpc('inventory_write', { p_action: 'delete', p_item: item.id, p_version: item.version });
          if (problem) throw problem;
          if (!valid()) return;
          editor.replaceChildren(); await refresh(true); notice.textContent = '已删除。';
        });
      }));more.append(menu);row.append(open,more);list.append(row);
    }
  }
  function edit(item: Item) {
    if (!valid() || busy || uncertainBatch || (editor.childElementCount && !confirm('切换编辑会放弃未保存的输入，继续吗？'))) return;
    editor.replaceChildren(node('h4', `编辑「${item.name}」`));
    const form = node('form'), inputs = fields(form, 'inventory-edit', item);
    form.append(node('p', '这里填写当前批次数量。更改单位不会自动换算，请同时核对数量。'));
    const save = node('button', '保存修改'); save.type = 'submit';
    form.append(save, button('取消编辑', () => { if (!busy) editor.replaceChildren(); }));
    form.addEventListener('submit', event => {
      event.preventDefault(); if (!form.reportValidity()) return;
      void run(async () => {
        const args = payload(inputs);
        const { error } = await client.rpc('inventory_write', { p_action: 'update', ...args, p_item: item.id, p_version: item.version });
        if (error) throw error;
        if (!valid()) return;
        editor.replaceChildren(); await refresh(true); notice.textContent = '库存批次已更新。';
      });
    }); editor.append(form); editor.scrollIntoView({ block: 'nearest' });
  }
  const submit = node('button', '新增／累加库存'); submit.type = 'submit'; add.append(submit);
  add.addEventListener('submit', event => {
    event.preventDefault(); if (!add.reportValidity()) return;
    void run(async () => {
      const args = payload(f);
      if (args.p_quantity <= 0) throw { code: '22023' };
      const signature = JSON.stringify({ ...args, p_name: args.p_name.toLowerCase() });
      if (signature !== requestPayload || !requestId) { requestPayload = signature; requestId = crypto.randomUUID(); }
      const { error } = await client.rpc('inventory_write', { p_action: 'add', ...args, p_request: requestId });
      if (error) throw error;
      if (!valid()) return;
      requestId = ''; requestPayload = ''; f.name.value = ''; f.quantity.value = '1'; f.expires_on.value = '';
      await refresh(true); notice.textContent = '库存已保存，同名、同单位、同到期日的批次已累加。';
    });
  });
  const bulk=node('details'), bulkText=node('textarea'), drafts=node('details'), preview=node('div'), planNotice=node('p');
  drafts.className='intent-adjustments';drafts.append(node('summary','修改识别结果'));
  planNotice.setAttribute('role','status');planNotice.setAttribute('aria-live','polite');
  bulkText.id='inventory-bulk-text'; bulkText.maxLength=2000; bulkText.rows=5;
  bulkText.placeholder='例如：买了6个鸡蛋；用了2个鸡蛋；牛奶喝完了；删除这批青菜';
  const bulkLabel=node('label','文字记账（最多2000字、20条）');bulkLabel.htmlFor=bulkText.id;
  type Draft = { row: HTMLElement; inputs: Record<string,HTMLInputElement>; action: HTMLSelectElement; choices: HTMLElement; selected: string[] };
  let rows: Draft[]=[], stock: Item[]=[], changes: any[]=[], frozen: any[]=[], batchId='', textDirty=false;
  const invalidate=()=>{if(uncertainBatch)return;changes=[];frozen=[];batchId='';preview.replaceChildren();planNotice.textContent='修改后请重新生成预览，再确认执行。';syncLedgerControls();};
  bulkText.addEventListener('input',()=>{textDirty=true;invalidate();planNotice.textContent='原文已修改，请重新点击AI整理。';});
  const readIntents=(selectedRows:Draft[]=rows)=>selectedRows.map(d=>({action:d.action.value,name:d.inputs.name.value.trim(),
    quantity:d.inputs.quantity.value===''?null:Number(d.inputs.quantity.value),unit:d.inputs.unit.value.trim()||null,
    expires_on:d.inputs.expires_on.value||null}));
  function renderChoices(d: Draft) {
    d.choices.replaceChildren();d.selected=[];
    const destructive=['clear','delete'].includes(d.action.value);
    d.inputs.quantity.required=!destructive; d.inputs.unit.required=!destructive;
    d.inputs.quantity.hidden=destructive;
    const quantityLabel=d.row.querySelector<HTMLLabelElement>(`label[for="${d.inputs.quantity.id}"]`);
    if(quantityLabel)quantityLabel.hidden=destructive;
    if(!destructive)return;
    const matches=stock.filter(r=>r.name.trim().toLowerCase()===d.inputs.name.value.trim().toLowerCase() &&
      (!d.inputs.unit.value||r.unit===d.inputs.unit.value.trim()) && (!d.inputs.expires_on.value||r.expires_on===d.inputs.expires_on.value));
    if(matches.length===1){d.choices.append(node('p','已匹配唯一批次，确认总体变动后执行。'));return;}
    d.choices.append(node('p','勾选要'+(d.action.value==='delete'?'永久删除':'清空删除')+'的批次；不勾选不执行。'));
    if(!matches.length)d.choices.append(node('p','没有匹配批次，请核对名称、单位和日期。'));
    for(const item of matches){
      const label=node('label'),check=node('input');check.type='checkbox';
      check.addEventListener('change',()=>{invalidate();d.selected=check.checked?[...d.selected,item.id]:d.selected.filter(id=>id!==item.id);});
      label.append(check,document.createTextNode(`${item.name} · ${item.quantity} ${item.unit} · ${item.expires_on??'未填日期'}`));d.choices.append(label);
    }
  }
  async function fetchStock() {
    const result=await client.from('inventory_items').select('id,name,quantity,unit,version,expires_on').eq('household_id',household).limit(101);
    if(result.error)throw result.error;
    if((result.data?.length??0)>100)throw {code:'P1003'};
    return (result.data??[]) as Item[];
  }
  const parse=button('AI 整理记账清单',()=>{
    if(busy||uncertainBatch||!valid()||!bulkText.value.trim())return;
    void run(async()=>{
      notice.textContent='正在整理，请稍候…';
      const {data,error}=await client.functions.invoke('inventory-parse',{body:{text:bulkText.value,household_id:household,protocol:'inventory-ledger-v2'}});
      if(!valid())return;
      if(error){
        let detail='整理失败，请稍后重试。';const response=(error as {context?:unknown}).context;
        if(response instanceof Response)try{const body=await response.json();if(typeof body.error==='string'&&body.error.length<200)detail=body.error;}catch{}
        if(valid())notice.textContent=detail+' 原文已保留。';return;
      }
      if(data?.protocol!=='inventory-ledger-v2'||!Array.isArray(data.items)||!data.items.length||data.items.length>20){notice.textContent='整理接口版本不匹配或结果无效，请完成新版函数部署并刷新网页。';return;}
      const snapshot=await fetchStock();if(!valid())return;stock=snapshot;
      invalidate();drafts.replaceChildren(node('summary','修改识别结果'));drafts.open=false;rows=[];textDirty=false;
      for(const [i,item] of data.items.entries()){
        const row=node('details');row.className='intent-row';const heading=node('summary');row.append(heading);
        const action=node('select');action.setAttribute('aria-label',`操作${i+1}类型`);
        for(const [value,text] of [['add','新增'],['consume','吃掉 / 使用'],['discard','丢弃数量'],['clear','用完移除'],['delete','永久删除记录']]){const option=node('option',text);option.value=value;action.append(option);}
        if(!['add','consume','discard','clear','delete'].includes(item.action)){notice.textContent='存在无法识别的操作，请重新整理。';drafts.replaceChildren(node('summary','修改识别结果'));rows=[];return;}
        action.value=item.action;row.append(action);
        const inputs=fields(row,`ledger-${i}`);inputs.name.value=item.name??'';inputs.quantity.value=item.quantity==null?'':String(item.quantity);inputs.unit.value=item.unit??'';inputs.expires_on.value=item.expires_on??'';
        const choices=node('div');row.append(choices);
        const draft:Draft={row,inputs,action,choices,selected:[]};rows.push(draft);
        const describe=()=>{const titles:Record<string,string>={add:'新增',consume:'使用',discard:'丢弃',clear:'用完',delete:'删除'};heading.textContent=`${inputs.name.value||'未命名'} · ${titles[action.value]} ${inputs.quantity.value}${inputs.unit.value}`;};describe();
        const formBody=node('div');formBody.className='intent-fields';
        const typeField=node('div');typeField.className='intent-field full';typeField.append(node('label','操作'),action);formBody.append(typeField);
        for(const [key,input] of Object.entries(inputs)){const label=row.querySelector(`label[for="${input.id}"]`);const field=node('div');field.className='intent-field'+(['name','expires_on'].includes(key)?' full':'');if(label)field.append(label);field.append(input);formBody.append(field);}
        row.append(formBody);
        for(const input of Object.values(inputs))input.addEventListener('input',()=>{invalidate();describe();renderChoices(draft);});
        action.addEventListener('change',()=>{invalidate();describe();renderChoices(draft);});renderChoices(draft);
        const remove=button('移除此条',()=>{if(busy||uncertainBatch)return;invalidate();rows=rows.filter(r=>r!==draft);row.remove();});remove.className='intent-remove';row.append(remove);drafts.append(row);
      }
      renderNet(snapshot);
      notice.textContent=changes.length?'已汇总总体变动，请核对结果后应用更改。':planNotice.textContent;
    });
  });
  function renderNet(snapshot:Item[],selectedRows:Draft[]=rows) {
    try{changes=planInventory(readIntents(selectedRows),snapshot,Object.fromEntries(selectedRows.map((r,i)=>[i,r.selected])));}
    catch(error){changes=[];preview.replaceChildren();const message=error instanceof Error?error.message:'请核对操作。';planNotice.textContent=message;drafts.open=true;for(const d of selectedRows)if(['clear','delete'].includes(d.action.value))(d.row as HTMLDetailsElement).open=true;return;}
    preview.replaceChildren(node('h4',changes.length?`总体变动 · ${changes.length} 个批次`:'库存没有净变化'));
    for(const c of changes){
      const entry=node('article');entry.className='net-entry';const copy=node('div');copy.className='net-copy';copy.append(node('strong',c.name));
      if(c.summary){const reason=node('span',c.summary);reason.className='entry-date';copy.append(reason);}
      if(c.expires_on){const date=node('span',c.expires_on);date.className='entry-date';copy.append(date);}
      const result=node('div');result.className='net-result';result.append(node('strong',`${c.before??0} → ${c.action==='delete'?0:c.after} ${c.unit}`));
      const state=node('span',c.action==='delete'?'删除记录':c.action==='add'?'新增库存':'更新数量');state.className=c.action==='delete'?'net-delete':'entry-date';result.append(state);entry.append(copy,result);preview.append(entry);
    }
    planNotice.textContent=changes.length?'已合并同一食材的操作；核对总体结果后应用。':'买入与消耗抵消，无需写入库存。';
    syncLedgerControls();
  }
  async function generatePlan(selectedRows:Draft[]=rows) {
    if(busy||uncertainBatch||!valid())return;
    if(textDirty){planNotice.textContent='原文已修改，请先重新点击AI整理。';return;}
    if(!selectedRows.length){planNotice.textContent='请先整理文字，生成要执行的操作。';return;}
    for(const d of selectedRows){
      const required=['clear','delete'].includes(d.action.value)?[d.inputs.name,d.inputs.unit,d.inputs.expires_on]:Object.values(d.inputs);
      if(required.some(input=>!input.reportValidity())){planNotice.textContent='请补齐当前操作的必填信息。';return;}
    }
    await run(async()=>{
      invalidate();const snapshot=await fetchStock();if(!valid())return;
      renderNet(snapshot,selectedRows);
    });
  }
  const showPlan=button('重新计算总体变动',()=>{void generatePlan();});
  const save=button('应用更改',()=>{
    if(busy||!valid()||(!uncertainBatch&&!changes.length))return;
    void run(async()=>{
      if(!uncertainBatch){frozen=changes.map(({summary,...change})=>JSON.parse(JSON.stringify(change)));batchId=crypto.randomUUID();}
      uncertainBatch=true;
      const {error}=await client.rpc('inventory_apply_changes',{p_household:household,p_request:batchId,p_changes:frozen});
      if(!valid())return;
      if(error){
        uncertainBatch=!['22023','42501','P1001','P1002','P1003','23505','PGRST202','42P01'].includes(error.code??'');
        if(uncertainBatch){notice.textContent='保存结果未知，清单已锁定。点击确认重试同一笔请求；请勿刷新或换厨房重新记账。';return;}
        invalidate();throw error;
      }
      uncertainBatch=false;invalidate();drafts.replaceChildren(node('summary','修改识别结果'));rows=[];bulkText.value='';await refresh(true);notice.textContent='记账已完成，库存已更新。';
    });
  });save.setAttribute('data-batch-retry','');
  syncLedgerControls=()=>{save.disabled=busy||(!changes.length&&!uncertainBatch);};
  syncLedgerControls();
  planNotice.textContent='先生成预览，核对后确认执行。同一食材会合并为最终变动。';
  bulk.className='entry-sheet';bulk.append(node('summary','文字记账 · 买入、消耗、清空'),bulkLabel,bulkText,node('p','点击整理会把输入文字发送给DeepSeek，不发送历史库存。支持新增、扣减、清零和删除；核对预览并确认后才执行。每分钟最多3次、每天30次。'),parse,planNotice,preview,save,drafts,showPlan);
  const manual=node('details');manual.className='entry-sheet';manual.append(node('summary','单条添加'),add);
  const toolbar=node('div');toolbar.className='inventory-toolbar';toolbar.append(button('文字记账',()=>{bulk.open=true;bulk.scrollIntoView({block:'start'});}),button('添加食材',()=>{manual.open=true;manual.scrollIntoView({block:'start'});}),button('刷新库存',()=>{if(!busy)void refresh();}));
  host.append(node('h3','厨房库存'),notice,toolbar,list,editor,bulk,manual);
  void refresh();
  const timer = setInterval(() => { if (valid() && !busy && !document.hidden) void refresh(); }, 30000);
  return () => { alive = false; sequence++; clearInterval(timer); };
}
