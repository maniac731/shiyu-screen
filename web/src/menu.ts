import {parseQuantity,formatQuantity} from './quantity.mjs';
import {openDialog} from './ui-dialog';
import {openCookingLog} from './menu-history-dialog';
import type {SupabaseClient} from '@supabase/supabase-js';
import {planInventory} from './inventory-plan.mjs';
import {kitchenIntents,recipeIngredients} from './kitchen-plan.mjs';
type Ingredient={name:string;quantity:number|null;unit:string|null};
type Dish={id:string;name:string;ingredients:string[];ingredient_defaults:Ingredient[];tag_ids:string[];notes:string;version:number;archived:boolean};
type Tag={id:string;name:string;version:number};
type MealDish={id:string|null;name:string;ingredients:string[];notes:string};
type Log={id:string;cooked_on:string;dishes:MealDish[];inventory_changes?:{name:string;unit:string;before:number;after:number|null;action:string}[];notes:string;version:number};
type Stock={id:string;name:string;quantity:number;unit:string;version:number;expires_on:string|null};
type Draft={name:string;notes:string;ingredients:Ingredient[];known:Dish|undefined;explicit:string[]};
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const btn=(text:string,fn:()=>void)=>{const b=node('button',text);b.type='button';b.onclick=fn;return b;};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const key=(s:string)=>s.trim().toLowerCase();
const defaults=(d:Dish)=>d.ingredient_defaults?.length?d.ingredient_defaults:d.ingredients.map(name=>({name,quantity:null,unit:null}));
function message(e:unknown){const c=(e as {code?:string})?.code;return c==='P1001'?'内容已变化，请重新整理核对。':c==='23505'?'已有同名菜品或标签，请修改原条目。':c==='42501'?'当前账号无法访问此厨房。':c==='P1003'?'已达到保存上限，请先整理。':c==='PGRST202'||c==='42P01'||c==='42703'?'菜单接口尚未更新，请先执行本轮 SQL 并部署函数。':c==='22023'?'请核对名称、用量、单位和日期。':'操作未完成，请检查网络后重试。';}
export function mountMenu(host:HTMLElement,client:SupabaseClient,household:string,current:()=>boolean,entry:{composer:HTMLElement;review:HTMLElement}){
 let alive=true,busy=false,uncertain=false,loaded=false,view:'dishes'|'history'='dishes',page=0,hasMore=false,sequence=0;
 let dishes:Dish[]=[],tags:Tag[]=[],stats:{dish_id:string;cooked_count:number;last_cooked:string}[]=[],drafts:Draft[]=[],stock:Stock[]=[];
 let pending:{rpc:string;args:Record<string,unknown>;success:()=>void}|null=null;
 const valid=()=>alive&&current(),status=node('p'),menuStatus=node('p');menuStatus.className='notice';status.className='notice';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const composer=node('section');composer.className='kitchen-composer';
 const prompt=node('label','记下厨房里的变化'),text=node('textarea');text.rows=3;text.maxLength=2000;text.placeholder='例如：买了6个鸡蛋，中午做了番茄炒蛋，还扔了一根黄瓜';prompt.append(text);
 const mode=btn('仅记录',()=>{if(busy||uncertain)return;only=!only;invalidate();renderMode();});let only=false;mode.className='mode-chip';mode.setAttribute('aria-pressed','false');
 const modeHelp=node('span','增加、做饭、消耗，一起记');modeHelp.className='mode-help';const modeBar=node('div');modeBar.className='mode-bar';modeBar.append(mode,modeHelp);
 const selected=new Set<string>(),tagBar=node('div');tagBar.className='tag-bar';tagBar.setAttribute('aria-label','本次菜品标签');
 const tagEditor=node('details');tagEditor.className='tag-editor';tagEditor.append(node('summary','管理标签'));const tagRows=node('div'),tagName=node('input');tagName.maxLength=20;tagName.placeholder='新标签';tagName.setAttribute('aria-label','新标签名称');
 const addTag=btn('添加标签',()=>{if(!tagName.value.trim())return;void write('menu_tag_write',{p_action:'add',p_name:tagName.value.trim()},()=>{tagName.value='';});});tagEditor.append(tagRows,tagName,addTag);
 const review=node('section'),editor=node('section');editor.className='menu-editor';
 const organize=btn('整理这段话',()=>{void parse();});const apply=btn('确认全部变更',()=>{void saveMeal();});apply.hidden=true;apply.dataset.retry='';
 const cancel=btn('取消本次整理',()=>{if(!busy&&!uncertain)invalidate();});cancel.className='secondary';cancel.hidden=true;
 const retry=btn('重试上次保存',()=>{void write('',{},()=>{});});retry.dataset.retry='';retry.hidden=true;
 const library=node('section'),history=node('section'),tabs=node('div');tabs.className='menu-segments';
 const dishTab=btn('我的拿手菜',()=>switchView('dishes')),logTab=btn('做饭记录',()=>switchView('history'));tabs.append(dishTab,logTab);
 const count=node('p'),search=node('input'),filters=node('div'),list=node('div');count.className='menu-achievement';search.type='search';search.placeholder='搜索菜名或食材';search.setAttribute('aria-label','搜索菜名或食材');filters.className='tag-bar';let filter='';
 const archive=node('details'),archiveList=node('div');archive.append(node('summary','已收起的菜品'),archiveList);
 const historyList=node('div'),pager=node('div');pager.className='inventory-toolbar';const before=btn('上一页',()=>{if(page){page--;void loadHistory();}}),after=btn('下一页',()=>{if(hasMore){page++;void loadHistory();}}),pageLabel=node('span');pager.append(before,pageLabel,after);history.append(historyList,pager);
 function lock(){[host,entry.composer,entry.review,...Array.from(document.querySelectorAll<HTMLElement>('.cooking-dialog'))].flatMap(root=>Array.from(root.querySelectorAll<HTMLInputElement>('button,input,textarea,select'))).forEach(c=>c.disabled=busy||(uncertain&&!c.hasAttribute('data-retry')));organize.disabled=busy||uncertain||!loaded;apply.disabled=busy||(!uncertain&&((!drafts.length&&!itemRows.length)||!canApply));retry.hidden=!uncertain;before.disabled=busy||uncertain||page===0;after.disabled=busy||uncertain||!hasMore;}
 let closeLog:(()=>void)|null=null;
 let canApply=false;
 function renderMode(){mode.setAttribute('aria-pressed',String(only));modeHelp.textContent=only?'只收录菜品，不记做饭、不扣库存':'增加、做饭、消耗，一起记';prompt.firstChild!.textContent=only?'记下你会做的菜':'记下厨房里的变化';apply.textContent=only?'确认收录到拿手菜':'确认全部变更';}
 function invalidate(){closePreview?.();drafts=[];itemRows=[];if(!busy)status.textContent=menuStatus.textContent='';review.replaceChildren();apply.hidden=cancel.hidden=true;canApply=false;}
 text.oninput=()=>{if(!uncertain)invalidate();};
 async function write(rpc:string,args:Record<string,unknown>,success:()=>void){
  if(!valid()||busy)return;if(!pending)pending={rpc,args:JSON.parse(JSON.stringify({...args,p_household:household,p_request:crypto.randomUUID()})),success};busy=true;lock();status.textContent=menuStatus.textContent='正在保存…';
  try{const {error}=await client.rpc(pending.rpc,pending.args);if(!valid())return;if(error){uncertain=!['22023','42501','P1001','P1003','23505','PGRST202','42P01','42703'].includes(error.code??'');if(!uncertain)pending=null;status.textContent=menuStatus.textContent=uncertain?'结果尚未确认，请重试同一操作，不要刷新或重复录入。':message(error);return;}const done=pending.success;pending=null;uncertain=false;done();document.dispatchEvent(new Event('kitchen-data-changed'));status.textContent=menuStatus.textContent='已保存。';await load();}
  catch{if(valid()){uncertain=true;status.textContent=menuStatus.textContent='结果尚未确认，请重试同一操作，不要刷新。';}}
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
  const add=(v:Ingredient)=>{const row=node('div');row.className='recipe-ingredient';const name=input(row,'食材',v.name),quantity=input(row,'用量',v.quantity==null?'':formatQuantity(v.quantity),'text'),unit=input(row,'单位',v.unit??'');name.maxLength=40;quantity.min='0.001';quantity.max='999999.999';quantity.step='0.001';quantity.inputMode='text';quantity.placeholder='例如 2 或 1/2';unit.maxLength=8;const r={name,quantity,unit};rows.push(r);const validate=()=>{const q=parseQuantity(quantity.value);quantity.setCustomValidity(q!==null&&(!Number.isFinite(q)||q<=0)?'请填写有效用量，例如 2 或 1/2（不能小于等于零）。':'');};quantity.addEventListener('input',validate);validate();for(const el of Object.values(r))el.oninput=changed;row.append(btn('移除',()=>{rows.splice(rows.indexOf(r),1);row.remove();changed();}));wrap.append(row);};initial.forEach(add);
  parent.append(btn('补充食材',()=>{if(rows.length<30){add({name:'',quantity:null,unit:null});changed();}}));
  return()=>rows.filter(r=>r.name.value.trim()).map(r=>({name:r.name.value.trim(),quantity:r.quantity.value===''?null:parseQuantity(r.quantity.value),unit:r.unit.value.trim()||null}));
 }
 function editDish(d:Dish){if(busy||uncertain)return;if(editor.childElementCount&&!confirm('放弃未保存的菜品编辑？'))return;closeLog?.();editor.replaceChildren(node('h3',d.name));const form=node('form'),name=input(form,'菜名',d.name);name.required=true;name.maxLength=60;
  const read=ingredientFields(form,defaults(d),()=>{}),notes=input(form,'备注',d.notes);notes.maxLength=500;const ids=new Set(d.tag_ids??[]),choices=node('div');choices.className='tag-bar';for(const t of tags){const b=btn(t.name,()=>{if(ids.has(t.id))ids.delete(t.id);else ids.add(t.id);b.setAttribute('aria-pressed',String(ids.has(t.id)));});b.className='tag-chip';b.setAttribute('aria-pressed',String(ids.has(t.id)));choices.append(b);}form.append(choices,node('p','这里保存日后做饭时默认弹出的用量；不会修改库存。'));
  form.append(btn('保存默认用量',()=>{if(!form.reportValidity())return;void write('menu_dish_save_v2',{p_id:d.id,p_version:d.version,p_name:name.value.trim(),p_ingredient_defaults:read(),p_notes:notes.value.trim(),p_tag_ids:[...ids]},()=>closeLog?.());}),btn('取消',()=>closeLog?.()));form.onsubmit=e=>e.preventDefault();editor.append(form);const modal=openDialog(host,`编辑${d.name}`,()=>busy,()=>{editor.replaceChildren();host.append(editor);closeLog=null;});modal.body.append(editor);closeLog=modal.close;
 }
 function renderDishes(){list.replaceChildren();archiveList.replaceChildren();count.textContent=`已解锁 ${dishes.length} 道拿手菜`;for(const d of dishes){if(filter&&!d.tag_ids?.includes(filter))continue;if(search.value.trim()&&!`${d.name} ${d.ingredients.join(' ')}`.includes(search.value.trim()))continue;
   const row=node('article');row.className='menu-dish-row';const body=btn('',()=>editDish(d));body.className='menu-dish-main';const copy=node('span');copy.append(node('strong',d.name));const detail=node('span',defaults(d).map(i=>`${i.name}${i.quantity==null?'':` ${formatQuantity(i.quantity)}${i.unit??''}`}`).join(' · '));detail.className='entry-date';copy.append(detail);const s=stats.find(x=>x.dish_id===d.id);if(s?.cooked_count){const meta=node('span',`累计吃过 ${s.cooked_count} 次 · 最近 ${s.last_cooked}`);meta.className='entry-date';copy.append(meta);}const labels=tags.filter(t=>d.tag_ids?.includes(t.id)).map(t=>t.name);if(labels.length){const meta=node('span',labels.join(' · '));meta.className='entry-date';copy.append(meta);}body.append(copy);row.append(body);
   const more=node('details');more.className='entry-more';const summary=node('summary','···');summary.setAttribute('aria-label',`${d.name}的操作`);const actions=node('div');actions.className='entry-menu';actions.append(btn('编辑用量',()=>{more.open=false;editDish(d);}),btn(d.archived?'恢复':'收起',()=>{if(confirm(d.archived?'恢复这道菜？':'收起这道菜？做饭记录会保留。'))void write('menu_dish_write',{p_action:d.archived?'restore':'archive',p_id:d.id,p_version:d.version},()=>{});}));more.append(summary,actions);row.append(more);(d.archived?archiveList:list).append(row);
  }if(!dishes.length)list.append(node('p','记下第一道拿手菜，就能解锁你的家庭菜单。'));archive.hidden=!archiveList.childElementCount;
 }
 const date=node('input');date.type='date';date.max=today();date.required=true;date.setAttribute('aria-label','做饭日期');let mealNotes='';
 let usages:{ingredient:Ingredient;check:HTMLInputElement;quantity:HTMLInputElement;unit:HTMLInputElement}[]=[],net:any[]=[];
 let closePreview:(()=>void)|null=null;let refreshPreview:(()=>void)|null=null;
 const netView=node('div'),planStatus=node('p');
 function previewDialog(title:string,panels:HTMLElement[],description:string){
  closePreview?.();const homes=panels.map(el=>({el,parent:el.parentNode!,next:el.nextSibling,hidden:el.hidden}));
  const modal=openDialog(host,title,()=>busy,()=>{for(const h of homes){h.el.hidden=h.hidden;h.parent.insertBefore(h.el,h.next?.parentNode===h.parent?h.next:null);}closePreview=null;refreshPreview=null;});
  closePreview=modal.close;const summary=node('p',description);modal.body.append(summary);refreshPreview=()=>{const changes=net.filter(c=>key(c.name)===key(title));const problem=panels.map(p=>p.querySelector('.item-error')?.textContent).filter(Boolean);summary.textContent=problem.join(' ')||(changes.length?changes.map(c=>`原有 ${formatQuantity(c.before??0)} ${c.unit} → ${c.action==='delete'?'移除':`剩余 ${formatQuantity(c.after)} ${c.unit}`}。${c.summary}`).join('；'):'请核对以下信息，关闭后确认全部变更才会保存。');};for(const panel of panels){panel.hidden=false;modal.body.append(panel);}
 }
 function previewCard(title:string,amount:string,label:string,open:()=>void){const b=btn('',open);b.className='review-result';b.append(node('strong',title),node('span',amount),node('small',label));return b;}
 function renderResultCards(errorIndex?:number,errorText=''){
  netView.replaceChildren();const shown=new Set<string>();
  for(const change of net){const related=itemRows.filter(r=>key(r.name.value)===key(change.name));const panels=[...new Set([...related.map(r=>r.element),...usages.filter(x=>x.check.checked&&key(x.ingredient.name)===key(change.name)).map(x=>x.quantity.closest<HTMLElement>('.menu-review-dish')!).filter(Boolean)])];const description=`原有 ${formatQuantity(change.before??0)} ${change.unit} → ${change.action==='delete'?'移除':`剩余 ${formatQuantity(change.after)} ${change.unit}`}。${change.summary}`;
   const card=previewCard(change.name,change.action==='delete'?'移除':`${formatQuantity(change.after)} ${change.unit}`,change.action==='delete'?'移除':related.some(r=>r.action.value==='set')?'校正':change.action==='add'?'增加':'消耗',()=>previewDialog(change.name,panels,description));netView.append(card);shown.add(key(change.name));}
  for(const [i,r] of itemRows.entries()){const name=r.name.value||'未命名食物';if(shown.has(key(name)))continue;shown.add(key(name));const matches=itemRows.filter(x=>key(x.name.value)===key(name));const invalid=i===errorIndex||matches.some(x=>itemRows.indexOf(x)===errorIndex);const label=invalid?'需要确认':errorText?'待核对':'数量不变';const card=previewCard(name,label,r.action.selectedOptions[0]?.textContent??'',()=>previewDialog(name,matches.map(x=>x.element),invalid?errorText:'修改以下识别结果，确认后才会保存。'));if(invalid)card.classList.add('needs-review');netView.append(card);}
 }

 type ItemRow={action:HTMLSelectElement;name:HTMLInputElement;quantity:HTMLInputElement;unit:HTMLInputElement;expiry:HTMLInputElement;selected:string[];element:HTMLElement;total:HTMLInputElement};
 let itemRows:ItemRow[]=[];
 function readItems(){return itemRows.map(r=>({action:r.action.value,name:r.name.value.trim(),quantity:r.quantity.value===''?null:parseQuantity(r.quantity.value),unit:r.unit.value.trim()||null,expires_on:r.expiry.value||null,covers_recipe:r.total.checked}));}
 function calculate(){for(const el of [entry.review,host,...Array.from(document.querySelectorAll<HTMLElement>('.cooking-dialog'))].flatMap(root=>Array.from(root.querySelectorAll('.item-error'))))el.remove();for(const el of Array.from(entry.review.querySelectorAll('[aria-invalid]')))el.removeAttribute('aria-invalid');net=[];canApply=false;netView.replaceChildren();if(only){renderResultCards(undefined,itemRows.length?'请关闭“仅记录”或移除此库存操作。':'');canApply=drafts.length>0&&!itemRows.length;planStatus.textContent=itemRows.length?'“仅记录”只收录菜品；本段包含库存操作，请关闭开关或移除这些操作。':'只收录菜品，不生成做饭记录，不修改库存。';lock();return;}
  try{for(const x of usages){x.ingredient.quantity=x.quantity.value===''?null:parseQuantity(x.quantity.value);x.ingredient.unit=x.unit.value.trim()||null;}
   const {intents}=kitchenIntents(readItems(),usages.map(x=>({...x.ingredient,selected:x.check.checked}))),selections=Object.fromEntries(itemRows.map((r,i)=>[i,r.selected]));
   net=intents.length?planInventory(intents,stock,selections):[];
   renderResultCards();
   planStatus.textContent=net.length?'核对结果后，确认全部变更。':drafts.length?'确认后保存做饭记录。':'数量与库存一致，无需修改。';canApply=net.length>0||drafts.length>0;
  }catch(e){const text=e instanceof Error?e.message:'请核对食材用量。';const index=(e as {intentIndex?:number}).intentIndex;renderResultCards(index,text);planStatus.textContent='有条目需要确认，点击查看。';const target=index==null?null:itemRows[index];if(target){const error=node('p',text);error.className='item-error';error.setAttribute('role','alert');target.element.append(error);}else{const usage=usages.find(x=>x.check.checked&&text.includes(x.ingredient.name));if(usage){const error=node('p',text);error.className='item-error';error.setAttribute('role','alert');usage.quantity.closest('.meal-ingredient')?.append(error);usage.quantity.setAttribute('aria-invalid','true');planStatus.textContent=text;}}}refreshPreview?.();lock();
 }
 function renderItems(items:any[]){
  for(const value of items){const row=node('article');row.className='menu-review-dish';row.hidden=true;const title=node('strong'),details=node('section');details.className='intent-row';const fields=node('div');fields.className='intent-fields';const action=node('select');action.setAttribute('aria-label','库存操作');for(const [v,t] of [['review','待确认操作'],['set','校正剩余'],['add','增加'],['consume','使用 / 吃掉'],['discard','丢弃'],['clear','用完'],['delete','删除记录']]){const o=node('option',t);o.value=v;action.append(o);}action.value=value.action;
   const name=input(fields,'食材',value.name),quantity=input(fields,'数量',value.quantity==null?'':formatQuantity(value.quantity),'text'),unit=input(fields,'单位',value.unit??''),expiry=input(fields,'到期日期',value.expires_on??'','date');name.maxLength=40;unit.maxLength=8;quantity.min='0.001';quantity.step='0.001';quantity.max='999999.999';quantity.inputMode='text';quantity.placeholder='例如 2 或 1/2';fields.prepend(action);details.append(fields);
   const total=node('input');total.type='checkbox';total.checked=value.covers_recipe===true;const totalLabel=node('label','此项是包含做饭在内的总消耗');totalLabel.prepend(total);details.append(totalLabel);total.onchange=()=>{calculate();};const r:ItemRow={action,name,quantity,unit,expiry,selected:[],element:row,total},choices=node('div');
   const update=()=>{totalLabel.hidden=!['consume','clear','delete'].includes(action.value);if(totalLabel.hidden)total.checked=false;title.textContent=`${action.selectedOptions[0].textContent} · ${name.value}${quantity.value?' '+quantity.value+' '+unit.value:''}`;choices.replaceChildren();r.selected=[];if(['clear','delete','set'].includes(action.value)){const matches=stock.filter(x=>key(x.name)===key(name.value)&&(!expiry.value||x.expires_on===expiry.value));if(matches.length>1){choices.append(node('p',action.value==='set'?'选择一个要校正的批次（不自动分摊总余量）':'选择要用完或移除的批次'));for(const batch of matches){const l=node('label',`${batch.name} · ${formatQuantity(batch.quantity)} ${batch.unit}${batch.expires_on?' · '+batch.expires_on:''}`),c=node('input');c.type='checkbox';c.onchange=()=>{if(c.checked)r.selected.push(batch.id);else r.selected=r.selected.filter(id=>id!==batch.id);calculate();};l.prepend(c);choices.append(l);}}}calculate();};
   for(const el of [action,name,unit,expiry])el.onchange=update;quantity.oninput=()=>{title.textContent=`${action.selectedOptions[0].textContent} · ${name.value} ${quantity.value} ${unit.value}`;calculate();};
   row.append(title,details,choices,btn('移除此项',()=>{closePreview?.();itemRows=itemRows.filter(x=>x!==r);row.remove();calculate();}));itemRows.push(r);review.append(row);update();
  }
 }
 function showReview(items:any[]){review.replaceChildren();usages=[];itemRows=[];const original=node('p',text.value);original.className='journal-message';review.append(original,node('h3',only?'收录到我的拿手菜':'核对这次厨房记录'));renderItems(items);
  if(!only&&drafts.length){const label=node('label','做饭日期');label.append(date);review.append(label);}
  for(const d of drafts){const row=node('article');row.className='menu-review-dish';row.hidden=true;row.append(node('strong',d.name));const card=previewCard(d.name,only?'收录菜品':'记录做饭',d.known?'拿手菜':'新菜',()=>previewDialog(d.name,[row],'核对本次做饭和食材用量，确认全部变更后才会保存。'));review.append(card);
   if(d.known)row.append(node('p',only?'已在拿手菜中，本次标签会加入菜品。':'用量来自已保存的菜品，可调整本次用量。'));
   else row.append(node('p','新菜，确认后自动加入我的拿手菜。'));
   if(only&&!d.known){const detail=node('section');detail.append(node('p','食材和默认用量（可选）'));const read=ingredientFields(detail,d.ingredients,()=>{d.ingredients=read();});row.append(detail);}
   if(!only)for(const ingredient of d.ingredients){const line=node('div');line.className='meal-ingredient';const check=node('input');check.type='checkbox';const label=node('label',ingredient.name);label.prepend(check);const qty=node('input');qty.type='text';qty.inputMode='text';qty.placeholder='2 或 1/2';qty.step='0.001';qty.min='0.001';qty.max='999999.999';qty.value=ingredient.quantity==null?'':formatQuantity(ingredient.quantity);qty.setAttribute('aria-label',`${d.name} ${ingredient.name}本次用量`);const unit=node('input');unit.value=ingredient.unit??'';unit.maxLength=8;unit.placeholder='单位';unit.setAttribute('aria-label',`${ingredient.name}单位`);
    const explicit=d.explicit.includes(key(ingredient.name)),exact=stock.some(s=>key(s.name)===key(ingredient.name)&&s.unit===ingredient.unit)||readItems().some(i=>i.action==='add'&&key(i.name)===key(ingredient.name)&&i.unit===ingredient.unit);check.checked=(explicit||exact)&&ingredient.quantity!=null;
    const minus=btn('−',()=>{qty.value=formatQuantity(Math.max(.001,Math.round(((parseQuantity(qty.value)||0)-1)*1000)/1000));calculate();}),plus=btn('+',()=>{qty.value=formatQuantity(Math.round(((parseQuantity(qty.value)||0)+1)*1000)/1000);calculate();});minus.setAttribute('aria-label',`${ingredient.name}减少用量`);plus.setAttribute('aria-label',`${ingredient.name}增加用量`);line.append(label,minus,qty,plus,unit);row.append(line);if((!exact&&!explicit)||ingredient.quantity==null){const hint=node('p','缺少默认用量或匹配库存，默认不扣；填写准确数量和单位后可勾选。');hint.className='entry-date';row.append(hint);}check.onchange=calculate;qty.oninput=calculate;unit.oninput=calculate;usages.push({ingredient,check,quantity:qty,unit});
   }
   if(!only&&!d.ingredients.length)row.append(node('p','尚未保存用量，本次不自动扣库存。确认后会自动收录，可在拿手菜里补全默认用量。'));review.append(row);
  }review.append(planStatus,netView);apply.hidden=cancel.hidden=false;calculate();
 }
 async function parse(){if(!valid()||busy||uncertain||!loaded||!text.value.trim())return;busy=true;lock();invalidate();status.textContent=menuStatus.textContent='正在整理…';try{
   const {data,error}=await client.functions.invoke('menu-parse',{body:{protocol:'kitchen-ledger-v2',household_id:household,text:text.value}});if(!valid())return;if(error)throw error;if(data?.protocol!=='kitchen-ledger-v2'||!Array.isArray(data.dishes)||!Array.isArray(data.items)||data.dishes.length+data.items.length<1||data.dishes.length+data.items.length>20)throw Error('protocol');
   const inventory=await client.from('inventory_items').select('id,name,quantity,unit,version,expires_on').eq('household_id',household).order('id').limit(101);if(!valid())return;if(inventory.error)throw inventory.error;stock=(inventory.data??[]) as Stock[];
   drafts=data.dishes.map((d:any)=>{const known=dishes.find(x=>!x.archived&&key(x.name)===key(d.name));return{name:d.name,notes:d.notes??'',known,explicit:(d.ingredient_defaults??[]).filter((i:any)=>i.quantity!=null).map((i:any)=>key(i.name)),ingredients:recipeIngredients(known?defaults(known):[],d.ingredient_defaults??[])};});date.value=data.cooked_on??today();mealNotes=data.notes??'';showReview(data.items);const ledger=entry.review.closest('.inventory-scroll');if(ledger)ledger.scrollTop=0;status.textContent=menuStatus.textContent='已整理，请核对后确认。';
  }catch(e){if(valid()){status.textContent=menuStatus.textContent=(e as {message?:string})?.message==='protocol'?'请先更新本轮 menu-parse 函数；原文已保留。':'整理未完成，原文已保留。请确认函数部署及网络。';}}finally{busy=false;if(valid())lock();}
 }
 async function saveMeal(){if(uncertain){await write('',{},()=>{});return;}if((!drafts.length&&!itemRows.length)||!canApply||(!only&&drafts.length&&!date.reportValidity()))return;calculate();if(!canApply)return;
  const payload=drafts.map(d=>({id:d.known?.id??null,version:d.known?.version??null,name:d.name,ingredients:d.ingredients.map(x=>x.name),ingredient_defaults:d.ingredients,notes:d.notes,save_to_library:true,tag_ids:[...new Set([...(d.known?.tag_ids??[]),...selected])]}));
  await write('kitchen_apply_v1',{p_mode:only?'record':'cook',p_cooked_on:only||!drafts.length?null:date.value,p_dishes:payload,p_notes:mealNotes,p_inventory_changes:only?[]:net.map(({summary,...c})=>c)},()=>{const hadDishes=drafts.length>0;invalidate();text.value='';if(hadDishes)switchView(only?'dishes':'history');});
 }
 function switchView(next:typeof view){closeLog?.();closeLog=null;view=next;library.hidden=next!=='dishes';history.hidden=next!=='history';dishTab.setAttribute('aria-pressed',String(next==='dishes'));logTab.setAttribute('aria-pressed',String(next==='history'));if(next==='history')void loadHistory();}
 async function loadHistory(){const turn=++sequence;const {data,error}=await client.from('cooking_logs').select('id,cooked_on,dishes,inventory_changes,notes,version').eq('household_id',household).order('cooked_on',{ascending:false}).order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*20,page*20+20);if(!valid()||turn!==sequence)return;if(error){status.textContent=menuStatus.textContent=message(error);return;}const logs=(data??[]) as Log[];if(!logs.length&&page){page--;void loadHistory();return;}historyList.replaceChildren();if(!logs.length)historyList.append(node('p','还没有做饭记录。'));
  for(const log of logs.slice(0,20)){
   const entry=btn('',()=>{closeLog?.();closeLog=openCookingLog(host,log,()=>busy,close=>{void write('menu_log_write',{p_action:'delete',p_id:log.id,p_version:log.version},()=>{close();closeLog=null;});});});
   entry.className='cooking-entry';entry.append(node('span',log.cooked_on),node('strong',log.dishes.map(d=>d.name).join('、')),node('span','查看详情'));historyList.append(entry);
  }hasMore=logs.length>20;pageLabel.textContent=`第 ${page+1} 页`;lock();
 }
 async function load(){const [ds,ts,ss]=await Promise.all([client.from('dishes').select('id,name,ingredients,ingredient_defaults,tag_ids,notes,version,archived').eq('household_id',household).order('name_key').limit(201),client.from('menu_tags').select('id,name,version').eq('household_id',household).order('name'),client.rpc('menu_dish_stats',{p_household:household})]);if(!valid())return;if(ds.error||ts.error||ss.error){status.textContent=menuStatus.textContent=message(ds.error??ts.error??ss.error);return;}dishes=(ds.data??[]) as Dish[];tags=(ts.data??[]) as Tag[];stats=ss.data??[];loaded=true;renderTags();renderDishes();if(view==='history')await loadHistory();lock();}
 search.oninput=renderDishes;library.append(count,search,filters,list,archive,tagEditor);
 const optional=node('details');optional.className='entry-help';optional.append(node('summary','标签与整理说明'),tagBar,node('p','标签只用于菜品分类。文字发送给DeepSeek，不发送库存或菜库；最多2000字、20条，每分钟3次、每天30次。确认后才保存。'));
 composer.append(prompt,modeBar,organize,optional);entry.composer.append(composer);entry.review.classList.add('kitchen-review');entry.review.append(status,retry,review,apply,cancel);host.append(menuStatus,editor,tabs,library,history);renderMode();switchView('dishes');lock();void load();
 return()=>{closePreview?.();closeLog?.();alive=false;sequence++;};
}
