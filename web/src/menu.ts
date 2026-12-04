import type {SupabaseClient} from '@supabase/supabase-js';
import {planInventory} from './inventory-plan.mjs';
type Ingredient={name:string;quantity:number|null;unit:string|null};
type Dish={id:string;name:string;ingredients:string[];ingredient_defaults:Ingredient[];tag_ids:string[];notes:string;version:number;archived:boolean};
type Tag={id:string;name:string;version:number};
type MealDish={id:string|null;name:string;ingredients:string[];notes:string};
type Log={id:string;cooked_on:string;dishes:MealDish[];inventory_changes?:{name:string;unit:string;before:number;after:number|null;action:string}[];notes:string;version:number};
type Stock={id:string;name:string;quantity:number;unit:string;version:number;expires_on:string|null};
type Draft={name:string;notes:string;ingredients:Ingredient[];known:Dish|undefined;save:boolean};
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const btn=(text:string,fn:()=>void)=>{const b=node('button',text);b.type='button';b.onclick=fn;return b;};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const key=(s:string)=>s.trim().toLowerCase();
const defaults=(d:Dish)=>d.ingredient_defaults?.length?d.ingredient_defaults:d.ingredients.map(name=>({name,quantity:null,unit:null}));
function message(e:unknown){const c=(e as {code?:string})?.code;return c==='P1001'?'内容已变化，请重新整理核对。':c==='23505'?'已有同名菜品或标签，请修改原条目。':c==='42501'?'当前账号无法访问此厨房。':c==='P1003'?'已达到保存上限，请先整理。':c==='PGRST202'||c==='42P01'||c==='42703'?'菜单接口尚未更新，请先执行本轮 SQL 并部署函数。':c==='22023'?'请核对名称、用量、单位和日期。':'操作未完成，请检查网络后重试。';}
export function mountMenu(host:HTMLElement,client:SupabaseClient,household:string,current:()=>boolean){
 let alive=true,busy=false,uncertain=false,loaded=false,view:'dishes'|'history'='dishes',page=0,hasMore=false,sequence=0;
 let dishes:Dish[]=[],tags:Tag[]=[],stats:{dish_id:string;cooked_count:number;last_cooked:string}[]=[],drafts:Draft[]=[],stock:Stock[]=[];
 let pending:{rpc:string;args:Record<string,unknown>;success:()=>void}|null=null;
 const valid=()=>alive&&current(),status=node('p');status.className='notice';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const composer=node('section');composer.className='menu-composer';
 const prompt=node('label','今天做了什么？'),text=node('textarea');text.rows=3;text.maxLength=2000;text.placeholder='例如：今天做了番茄炒蛋和清炒西兰花';prompt.append(text);
 const mode=btn('仅记录',()=>{if(busy||uncertain)return;only=!only;invalidate();renderMode();});let only=false;mode.className='mode-chip';mode.setAttribute('aria-pressed','false');
 const modeHelp=node('span','记录做饭，并确认食材消耗');modeHelp.className='mode-help';const modeBar=node('div');modeBar.className='mode-bar';modeBar.append(mode,modeHelp);
 const selected=new Set<string>(),tagBar=node('div');tagBar.className='tag-bar';tagBar.setAttribute('aria-label','本次菜品标签');
 const tagEditor=node('details');tagEditor.className='tag-editor';tagEditor.append(node('summary','管理标签'));const tagRows=node('div'),tagName=node('input');tagName.maxLength=20;tagName.placeholder='新标签';tagName.setAttribute('aria-label','新标签名称');
 const addTag=btn('添加标签',()=>{if(!tagName.value.trim())return;void write('menu_tag_write',{p_action:'add',p_name:tagName.value.trim()},()=>{tagName.value='';});});tagEditor.append(tagRows,tagName,addTag);
 const review=node('section'),editor=node('section');editor.className='menu-editor';
 const organize=btn('整理这段话',()=>{void parse();});const apply=btn('确认记录并更新库存',()=>{void saveMeal();});apply.hidden=true;apply.dataset.retry='';
 const cancel=btn('取消本次整理',()=>{if(!busy&&!uncertain)invalidate();});cancel.className='secondary';cancel.hidden=true;
 const retry=btn('重试上次保存',()=>{void write('',{},()=>{});});retry.dataset.retry='';retry.hidden=true;
 const library=node('section'),history=node('section'),tabs=node('div');tabs.className='menu-segments';
 const dishTab=btn('我的拿手菜',()=>switchView('dishes')),logTab=btn('做饭记录',()=>switchView('history'));tabs.append(dishTab,logTab);
 const count=node('p'),search=node('input'),filters=node('div'),list=node('div');count.className='menu-achievement';search.type='search';search.placeholder='搜索菜名或食材';search.setAttribute('aria-label','搜索菜名或食材');filters.className='tag-bar';let filter='';
 const archive=node('details'),archiveList=node('div');archive.append(node('summary','已收起的菜品'),archiveList);
 const historyList=node('div'),pager=node('div');pager.className='inventory-toolbar';const before=btn('上一页',()=>{if(page){page--;void loadHistory();}}),after=btn('下一页',()=>{if(hasMore){page++;void loadHistory();}}),pageLabel=node('span');pager.append(before,pageLabel,after);history.append(historyList,pager);
 function lock(){host.querySelectorAll<HTMLInputElement>('button,input,textarea,select').forEach(c=>c.disabled=busy||(uncertain&&!c.hasAttribute('data-retry')));organize.disabled=busy||uncertain||!loaded;apply.disabled=busy||(!uncertain&&(!drafts.length||!canApply));retry.hidden=!uncertain;before.disabled=busy||uncertain||page===0;after.disabled=busy||uncertain||!hasMore;}
 let canApply=false;
 function renderMode(){mode.setAttribute('aria-pressed',String(only));modeHelp.textContent=only?'只收录菜品，不记做饭、不扣库存':'记录做饭，并确认食材消耗';prompt.firstChild!.textContent=only?'记下你会做的菜':'今天做了什么？';apply.textContent=only?'确认收录到拿手菜':'确认记录并更新库存';}
 function invalidate(){drafts=[];review.replaceChildren();apply.hidden=cancel.hidden=true;canApply=false;}
 text.oninput=()=>{if(!uncertain)invalidate();};
 async function write(rpc:string,args:Record<string,unknown>,success:()=>void){
  if(!valid()||busy)return;if(!pending)pending={rpc,args:JSON.parse(JSON.stringify({...args,p_household:household,p_request:crypto.randomUUID()})),success};busy=true;lock();status.textContent='正在保存…';
  try{const {error}=await client.rpc(pending.rpc,pending.args);if(!valid())return;if(error){uncertain=!['22023','42501','P1001','P1003','23505','PGRST202','42P01','42703'].includes(error.code??'');if(!uncertain)pending=null;status.textContent=uncertain?'结果尚未确认，请重试同一操作，不要刷新或重复录入。':message(error);return;}const done=pending.success;pending=null;uncertain=false;done();status.textContent='已保存。';await load();}
  catch{if(valid()){uncertain=true;status.textContent='结果尚未确认，请重试同一操作，不要刷新。';}}
  finally{busy=false;if(valid())lock();}
 }
 function renderTags(){tagBar.replaceChildren();tagRows.replaceChildren();filters.replaceChildren();for(const id of selected)if(!tags.some(t=>t.id===id))selected.delete(id);
  const all=btn('全部',()=>{filter='';renderDishes();renderTags();});all.className='tag-chip';all.setAttribute('aria-pressed',String(!filter));filters.append(all);
  for(const t of tags){const chip=btn(t.name,()=>{if(selected.has(t.id))selected.delete(t.id);else selected.add(t.id);renderTags();});chip.className='tag-chip';chip.setAttribute('aria-pressed',String(selected.has(t.id)));tagBar.append(chip);
   const f=btn(t.name,()=>{filter=t.id;renderDishes();renderTags();});f.className='tag-chip';f.setAttribute('aria-pressed',String(filter===t.id));filters.append(f);
   const row=node('div');row.className='tag-manage-row';const name=node('input');name.value=t.name;name.maxLength=20;name.setAttribute('aria-label',`标签${t.name}`);row.append(name,btn('改名',()=>{if(name.value.trim())void write('menu_tag_write',{p_action:'update',p_id:t.id,p_version:t.version,p_name:name.value.trim()},()=>{});}),btn('删除',()=>{if(confirm('删除此标签？菜品会保留。'))void write('menu_tag_write',{p_action:'delete',p_id:t.id,p_version:t.version},()=>{selected.delete(t.id);if(filter===t.id)filter='';});}));tagRows.append(row);
  }lock();
 }
 function input(parent:HTMLElement,label:string,value='',type='text'){const l=node('label',label),i=node('input');i.type=type;i.value=value;l.append(i);parent.append(l);return i;}
 function ingredientFields(parent:HTMLElement,initial:Ingredient[],changed:()=>void){
  const rows:{name:HTMLInputElement;quantity:HTMLInputElement;unit:HTMLInputElement}[]=[],wrap=node('div');parent.append(wrap);
  const add=(v:Ingredient)=>{const row=node('div');row.className='recipe-ingredient';const name=input(row,'食材',v.name),quantity=input(row,'用量',v.quantity==null?'':String(v.quantity),'number'),unit=input(row,'单位',v.unit??'');name.maxLength=40;quantity.min='0.001';quantity.max='999999.999';quantity.step='0.001';quantity.inputMode='decimal';unit.maxLength=8;const r={name,quantity,unit};rows.push(r);for(const el of Object.values(r))el.oninput=changed;row.append(btn('移除',()=>{rows.splice(rows.indexOf(r),1);row.remove();changed();}));wrap.append(row);};initial.forEach(add);
  parent.append(btn('补充食材',()=>{if(rows.length<30){add({name:'',quantity:null,unit:null});changed();}}));
  return()=>rows.filter(r=>r.name.value.trim()).map(r=>({name:r.name.value.trim(),quantity:r.quantity.value===''?null:Number(r.quantity.value),unit:r.unit.value.trim()||null}));
 }
 function editDish(d:Dish){if(busy||uncertain)return;if(editor.childElementCount&&!confirm('放弃未保存的菜品编辑？'))return;editor.replaceChildren(node('h3',d.name));const form=node('form'),name=input(form,'菜名',d.name);name.required=true;name.maxLength=60;
  const read=ingredientFields(form,defaults(d),()=>{}),notes=input(form,'备注',d.notes);notes.maxLength=500;const ids=new Set(d.tag_ids??[]),choices=node('div');choices.className='tag-bar';for(const t of tags){const b=btn(t.name,()=>{if(ids.has(t.id))ids.delete(t.id);else ids.add(t.id);b.setAttribute('aria-pressed',String(ids.has(t.id)));});b.className='tag-chip';b.setAttribute('aria-pressed',String(ids.has(t.id)));choices.append(b);}form.append(choices,node('p','这里保存日后做饭时默认弹出的用量；不会修改库存。'));
  form.append(btn('保存默认用量',()=>{if(!form.reportValidity())return;void write('menu_dish_save_v2',{p_id:d.id,p_version:d.version,p_name:name.value.trim(),p_ingredient_defaults:read(),p_notes:notes.value.trim(),p_tag_ids:[...ids]},()=>editor.replaceChildren());}),btn('取消',()=>editor.replaceChildren()));form.onsubmit=e=>e.preventDefault();editor.append(form);editor.scrollIntoView({block:'nearest'});
 }
 function renderDishes(){list.replaceChildren();archiveList.replaceChildren();count.textContent=`已解锁 ${dishes.length} 道拿手菜`;for(const d of dishes){if(filter&&!d.tag_ids?.includes(filter))continue;if(search.value.trim()&&!`${d.name} ${d.ingredients.join(' ')}`.includes(search.value.trim()))continue;
   const row=node('article');row.className='menu-dish-row';const body=btn('',()=>editDish(d));body.className='menu-dish-main';const copy=node('span');copy.append(node('strong',d.name));const detail=node('span',defaults(d).map(i=>`${i.name}${i.quantity==null?'':` ${i.quantity}${i.unit??''}`}`).join(' · '));detail.className='entry-date';copy.append(detail);const s=stats.find(x=>x.dish_id===d.id);if(s?.cooked_count){const meta=node('span',`做过 ${s.cooked_count} 次 · 最近 ${s.last_cooked}`);meta.className='entry-date';copy.append(meta);}const labels=tags.filter(t=>d.tag_ids?.includes(t.id)).map(t=>t.name);if(labels.length){const meta=node('span',labels.join(' · '));meta.className='entry-date';copy.append(meta);}body.append(copy);row.append(body);
   const more=node('details');more.className='entry-more';const summary=node('summary','···');summary.setAttribute('aria-label',`${d.name}的操作`);const actions=node('div');actions.className='entry-menu';actions.append(btn('编辑用量',()=>{more.open=false;editDish(d);}),btn(d.archived?'恢复':'收起',()=>{if(confirm(d.archived?'恢复这道菜？':'收起这道菜？做饭记录会保留。'))void write('menu_dish_write',{p_action:d.archived?'restore':'archive',p_id:d.id,p_version:d.version},()=>{});}));more.append(summary,actions);row.append(more);(d.archived?archiveList:list).append(row);
  }if(!dishes.length)list.append(node('p','记下第一道拿手菜，就能解锁你的家庭菜单。'));archive.hidden=!archiveList.childElementCount;
 }
 const date=node('input');date.type='date';date.max=today();date.required=true;date.setAttribute('aria-label','做饭日期');let mealNotes='';
 let usages:{ingredient:Ingredient;check:HTMLInputElement;quantity:HTMLInputElement;unit:HTMLInputElement}[]=[],net:any[]=[];
 const netView=node('div'),planStatus=node('p');
 function calculate(){net=[];canApply=false;netView.replaceChildren();if(only){canApply=true;lock();return;}
  try{for(const x of usages){x.ingredient.quantity=x.quantity.value===''?null:Number(x.quantity.value);x.ingredient.unit=x.unit.value.trim()||null;}const intents=usages.filter(x=>x.check.checked).map(x=>({action:'consume',name:x.ingredient.name,quantity:x.quantity.value===''?null:Number(x.quantity.value),unit:x.unit.value.trim()}));net=intents.length?planInventory(intents,stock):[];
   for(const c of net){const row=node('div');row.className='net-entry';row.append(node('strong',c.name),node('span',`${c.before} → ${c.action==='delete'?'用完':c.after} ${c.unit}`));netView.append(row);}planStatus.textContent=intents.length?'以上为本次库存总体变动，确认后与做饭记录一起保存。':'本次不扣库存，只保存做饭记录。';canApply=true;
  }catch(e){planStatus.textContent=e instanceof Error?e.message:'请核对食材用量。';}lock();
 }
 function showReview(){review.replaceChildren();usages=[];review.append(node('h3',only?'收录到我的拿手菜':'确认这次的食材消耗'));
  if(!only){const label=node('label','做饭日期');label.append(date);review.append(label);}
  for(const d of drafts){const row=node('article');row.className='menu-review-dish';row.append(node('strong',d.name));
   if(d.known)row.append(node('p',only?'已在拿手菜中，本次标签会加入菜品。':'用量来自已保存的菜品，可调整本次用量。'));
   else if(!only){const label=node('label','同时收录到我的拿手菜'),check=node('input');check.type='checkbox';check.checked=d.save;check.onchange=()=>d.save=check.checked;label.prepend(check);row.append(label);}
   if(only&&!d.known){const detail=node('details');detail.append(node('summary','食材和默认用量（可选）'));const read=ingredientFields(detail,d.ingredients,()=>{d.ingredients=read();});row.append(detail);}
   if(!only)for(const ingredient of d.ingredients){const line=node('div');line.className='meal-ingredient';const check=node('input');check.type='checkbox';const label=node('label',ingredient.name);label.prepend(check);const qty=node('input');qty.type='number';qty.inputMode='decimal';qty.step='0.001';qty.min='0.001';qty.max='999999.999';qty.value=ingredient.quantity==null?'':String(ingredient.quantity);qty.setAttribute('aria-label',`${d.name} ${ingredient.name}本次用量`);const unit=node('input');unit.value=ingredient.unit??'';unit.maxLength=8;unit.placeholder='单位';unit.setAttribute('aria-label',`${ingredient.name}单位`);
    const exact=stock.some(s=>key(s.name)===key(ingredient.name)&&s.unit===ingredient.unit);check.checked=exact&&ingredient.quantity!=null;
    const minus=btn('−',()=>{qty.value=String(Math.max(.001,Math.round(((Number(qty.value)||0)-1)*1000)/1000));calculate();}),plus=btn('+',()=>{qty.value=String(Math.round(((Number(qty.value)||0)+1)*1000)/1000);calculate();});minus.setAttribute('aria-label',`${ingredient.name}减少用量`);plus.setAttribute('aria-label',`${ingredient.name}增加用量`);line.append(label,minus,qty,plus,unit);row.append(line);if(!exact||ingredient.quantity==null){const hint=node('p','缺少默认用量或匹配库存，默认不扣；填写准确数量和单位后可勾选。');hint.className='entry-date';row.append(hint);}check.onchange=calculate;qty.oninput=calculate;unit.oninput=calculate;usages.push({ingredient,check,quantity:qty,unit});
   }
   if(!only&&!d.ingredients.length)row.append(node('p','尚未保存用量，本次不自动扣库存。可先收录，之后在拿手菜里补全默认用量。'));review.append(row);
  }review.append(planStatus,netView);apply.hidden=cancel.hidden=false;calculate();
 }
 async function parse(){if(!valid()||busy||uncertain||!loaded||!text.value.trim())return;busy=true;lock();invalidate();status.textContent='正在整理…';try{
   const {data,error}=await client.functions.invoke('menu-parse',{body:{protocol:'menu-text-v2',household_id:household,text:text.value}});if(!valid())return;if(error)throw error;if(data?.protocol!=='menu-text-v2'||!Array.isArray(data.dishes)||!data.dishes.length||data.dishes.length>20)throw Error('protocol');
   const inventory=only?{data:[],error:null}:await client.from('inventory_items').select('id,name,quantity,unit,version,expires_on').eq('household_id',household).order('id').limit(101);if(!valid())return;if(inventory.error)throw inventory.error;stock=(inventory.data??[]) as Stock[];
   drafts=data.dishes.map((d:any)=>{const known=dishes.find(x=>!x.archived&&key(x.name)===key(d.name));return{name:d.name,notes:d.notes??'',known,save:only,ingredients:JSON.parse(JSON.stringify(known?defaults(known):(d.ingredient_defaults??(d.ingredients??[]).map((name:string)=>({name,quantity:null,unit:null})))))};});date.value=data.cooked_on??today();mealNotes=data.notes??'';showReview();status.textContent='已整理，请核对后确认。';
  }catch(e){if(valid()){status.textContent=(e as {message?:string})?.message==='protocol'?'请先更新 menu-parse 函数；原文已保留。':'整理未完成，原文已保留。请确认函数部署及网络。';}}finally{busy=false;if(valid())lock();}
 }
 async function saveMeal(){if(uncertain){await write('',{},()=>{});return;}if(!drafts.length||!canApply||(!only&&!date.reportValidity()))return;calculate();if(!canApply)return;
  const payload=drafts.map(d=>({id:d.known?.id??null,version:d.known?.version??null,name:d.name,ingredients:d.ingredients.map(x=>x.name),ingredient_defaults:d.ingredients,notes:d.notes,save_to_library:only||d.save,tag_ids:[...new Set([...(d.known?.tag_ids??[]),...selected])]}));
  await write('menu_apply_v2',{p_mode:only?'record':'cook',p_cooked_on:only?null:date.value,p_dishes:payload,p_notes:mealNotes,p_inventory_changes:only?[]:net.map(({summary,...c})=>c)},()=>{invalidate();text.value='';switchView(only?'dishes':'history');});
 }
 function switchView(next:typeof view){view=next;library.hidden=next!=='dishes';history.hidden=next!=='history';dishTab.setAttribute('aria-pressed',String(next==='dishes'));logTab.setAttribute('aria-pressed',String(next==='history'));if(next==='history')void loadHistory();}
 async function loadHistory(){const turn=++sequence;const {data,error}=await client.from('cooking_logs').select('id,cooked_on,dishes,inventory_changes,notes,version').eq('household_id',household).order('cooked_on',{ascending:false}).order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*20,page*20+20);if(!valid()||turn!==sequence)return;if(error){status.textContent=message(error);return;}const logs=(data??[]) as Log[];if(!logs.length&&page){page--;void loadHistory();return;}historyList.replaceChildren();if(!logs.length)historyList.append(node('p','还没有做饭记录。'));
  for(const log of logs.slice(0,20)){const entry=node('details');entry.className='cooking-entry';const summary=node('summary');summary.append(node('span',log.cooked_on),node('strong',log.dishes.map(d=>d.name).join('、')));entry.append(summary);for(const d of log.dishes){entry.append(node('h4',d.name));if(d.ingredients.length)entry.append(node('p',d.ingredients.join(' · ')));}if(log.inventory_changes?.length){entry.append(node('h4','本次消耗'));for(const c of log.inventory_changes)entry.append(node('p',`${c.name} ${Math.round((Number(c.before)-Number(c.after??0))*1000)/1000} ${c.unit}`));}if(log.notes)entry.append(node('p',log.notes));entry.append(btn('删除这次记录',()=>{if(confirm('删除这次做饭记录？菜库和已经发生的库存变动不会恢复。'))void write('menu_log_write',{p_action:'delete',p_id:log.id,p_version:log.version},()=>{});}));historyList.append(entry);}hasMore=logs.length>20;pageLabel.textContent=`第 ${page+1} 页`;lock();
 }
 async function load(){const [ds,ts,ss]=await Promise.all([client.from('dishes').select('id,name,ingredients,ingredient_defaults,tag_ids,notes,version,archived').eq('household_id',household).order('name_key').limit(201),client.from('menu_tags').select('id,name,version').eq('household_id',household).order('name'),client.rpc('menu_dish_stats',{p_household:household})]);if(!valid())return;if(ds.error||ts.error||ss.error){status.textContent=message(ds.error??ts.error??ss.error);return;}dishes=(ds.data??[]) as Dish[];tags=(ts.data??[]) as Tag[];stats=ss.data??[];loaded=true;renderTags();renderDishes();if(view==='history')await loadHistory();lock();}
 search.oninput=renderDishes;library.append(count,search,filters,list,archive);composer.append(prompt,modeBar,tagBar,tagEditor,node('p','可以使用输入法语音输入。整理文字发送给 DeepSeek；标签只分类，不改变库存操作。与库存整理共用每分钟3次、每天30次额度。'),organize);host.append(composer,status,retry,review,apply,cancel,editor,tabs,library,history);renderMode();switchView('dishes');lock();void load();
 return()=>{alive=false;sequence++;};
}
