import type {SupabaseClient} from '@supabase/supabase-js';

type Dish={id:string;name:string;ingredients:string[];notes:string;version:number;archived:boolean};
type Log={id:string;cooked_on:string;dishes:{id:string;name:string;ingredients:string[];notes:string}[];notes:string;version:number};
type Stat={dish_id:string;cooked_count:number;last_cooked:string|null};
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const btn=(text:string,fn:()=>void)=>{const b=node('button',text);b.type='button';b.onclick=fn;return b;};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function message(error:unknown){const code=(error as {code?:string})?.code;return code==='P1001'?'内容已被修改，请刷新核对后重试。':code==='23505'?'已有同名菜品，请修改原菜品或从收起列表恢复。':code==='P1003'?'已达到菜品或记录数量上限，请先整理。':code==='42501'?'当前账号无法访问此厨房。':code==='22023'?'请核对名称、食材、日期和备注。':code==='PGRST202'||code==='42P01'?'菜单接口尚未部署，请先完成新增SQL。':'操作未完成，请检查网络后重试。';}
export function mountMenu(host:HTMLElement,client:SupabaseClient,household:string,current:()=>boolean){
 let alive=true,busy=false,uncertain=false,view:'dishes'|'history'='dishes',page=0,sequence=0;
 let pendingSuccess=()=>{};let hasMore=false;
 let dishes:Dish[]=[],stats:Stat[]=[],pending:{rpc:string;args:Record<string,unknown>}|null=null;
 const valid=()=>alive&&current();
 const status=node('p');status.className='notice';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const tabs=node('div');tabs.className='menu-segments';
 const library=node('section'),history=node('section'),editor=node('section');editor.className='menu-editor';
 const search=node('input');search.type='search';search.placeholder='搜索菜名或食材';search.setAttribute('aria-label','搜索菜名或食材');
 const list=node('div'),archive=node('details');archive.append(node('summary','已收起的菜品'));const archivedList=node('div');archive.append(archivedList);
 const statsLine=node('p');statsLine.className='muted';
 const addDish=btn('新增菜品',()=>openDish()),addLog=btn('记录做饭',()=>openLog());
 const tools=node('div');tools.className='inventory-toolbar';tools.append(addDish,addLog,btn('刷新',()=>{if(!busy&&!uncertain)void load();}));
 const dishTab=btn('我会做的菜',()=>switchView('dishes')),logTab=btn('做饭记录',()=>switchView('history'));tabs.append(dishTab,logTab);
 function switchView(next:typeof view){view=next;library.hidden=next!=='dishes';history.hidden=next!=='history';dishTab.setAttribute('aria-pressed',String(next==='dishes'));logTab.setAttribute('aria-pressed',String(next==='history'));if(next==='history')void loadHistory();}
 function lock(){host.querySelectorAll<HTMLInputElement>('button,input,textarea,select').forEach(c=>{c.disabled=busy||(uncertain&&!c.hasAttribute('data-menu-retry'));});retry.hidden=!uncertain;before.disabled=busy||uncertain||page===0;after.disabled=busy||uncertain||!hasMore;}
 function startEditor(){if(busy||uncertain)return false;if(editor.childElementCount&&!confirm('切换会放弃未保存的输入，继续吗？'))return false;editor.replaceChildren();pending=null;return true;}
 function field(form:HTMLElement,title:string,value='',multiline=false){const label=node('label',title),input=multiline?node('textarea'):node('input');input.value=value;label.append(input);form.append(label);return input;}
 async function write(rpc:string,args:Record<string,unknown>,success:()=>void){
  if(!valid()||busy)return;
  if(!pending){pending={rpc,args:{...args,p_household:household,p_request:crypto.randomUUID()}};pendingSuccess=success;}
  busy=true;lock();status.textContent='正在保存…';
  try{
   const {error}=await client.rpc(pending.rpc,pending.args);if(!valid())return;
   if(error){uncertain=!['22023','42501','P1001','P1003','23505','PGRST202','42P01'].includes(error.code??'');if(!uncertain)pending=null;status.textContent=uncertain?'结果尚未确认，请重试同一操作。请勿刷新或重新录入。':message(error);return;}
   uncertain=false;pending=null;pendingSuccess();status.textContent='已保存。';await load();
  }catch{if(valid()){uncertain=true;status.textContent='结果尚未确认，请重试同一操作；不要刷新或重复录入。';}}
  finally{busy=false;if(valid())lock();}
 }
 function openDish(dish?:Dish){
  if(!startEditor())return;
  editor.append(node('h3',dish?'编辑菜品':'新增一道会做的菜'));const form=node('form');
  const name=field(form,'菜名',dish?.name??'');name.required=true;name.maxLength=60;
  const ingredients=field(form,'食材组合',dish?.ingredients.join('、')??'',true);ingredients.required=true;ingredients.maxLength=1500;ingredients.placeholder='例如：番茄、鸡蛋（用逗号、顿号或换行分隔）';
  const notes=field(form,'备注（可选）',dish?.notes??'',true);notes.maxLength=500;
  form.append(node('p','只记食材组合，不需要填写做法，也不会自动扣库存。'));
  const save=btn('保存菜品',()=>{if(uncertain){void write('',{},()=>editor.replaceChildren());return;}if(!form.reportValidity())return;
   const parts=[...new Set(ingredients.value.split(/[、,，;；\n]+/).map(x=>x.trim()).filter(Boolean))];
   if(!name.value.trim()||!parts.length||parts.length>30||parts.some(x=>[...x].length>40)){status.textContent='请填写菜名和1–30种食材，每种食材不超过40字。';return;}
   void write('menu_dish_write',{p_action:dish?'update':'add',p_id:dish?.id??null,p_version:dish?.version??null,p_name:name.value.trim(),p_ingredients:parts,p_notes:notes.value.trim()},()=>editor.replaceChildren());
  });save.setAttribute('data-menu-retry','');form.append(save,btn('取消',()=>{if(!busy&&!uncertain){editor.replaceChildren();pending=null;}}));form.onsubmit=e=>{e.preventDefault();save.click();};editor.append(form);editor.scrollIntoView({block:'nearest'});
 }
 function openLog(initial:string[]=[]){
  if(!startEditor())return;
  const available=dishes.filter(d=>!d.archived);if(!available.length){status.textContent='先添加一道你会做的菜，再记录做饭。';return;}
  editor.append(node('h3','记录这次做了什么'));const form=node('form'),date=field(form,'做饭日期',today()) as HTMLInputElement;date.type='date';date.required=true;date.max=today();
  const selected=new Set(initial),choices=node('div');choices.className='menu-dish-picker';choices.append(node('p','选择本次做的菜（最多20道）'));
  const filter=node('input');filter.type='search';filter.placeholder='查找这次做的菜';filter.setAttribute('aria-label','查找这次做的菜');choices.append(filter);
  const labels:{node:HTMLElement;text:string}[]=[];
  for(const d of available){const label=node('label'),check=node('input');check.type='checkbox';check.checked=selected.has(d.id);check.onchange=()=>{if(check.checked)selected.add(d.id);else selected.delete(d.id);};label.append(check,document.createTextNode(d.name));choices.append(label);labels.push({node:label,text:d.name});}
  filter.oninput=()=>{for(const x of labels)x.node.hidden=!x.text.includes(filter.value.trim());};form.append(choices);
  const notes=field(form,'本次备注（可选）','',true);notes.maxLength=500;
  const save=btn('保存做饭记录',()=>{if(uncertain){void write('',{},()=>editor.replaceChildren());return;}if(!form.reportValidity())return;if(!selected.size||selected.size>20){status.textContent='请选择1–20道菜。';return;}
   void write('menu_log_write',{p_action:'add',p_dishes:[...selected],p_cooked_on:date.value,p_notes:notes.value.trim()},()=>{editor.replaceChildren();switchView('history');});
  });save.setAttribute('data-menu-retry','');form.append(save,btn('取消',()=>{if(!busy&&!uncertain){editor.replaceChildren();pending=null;}}));form.onsubmit=e=>{e.preventDefault();save.click();};editor.append(form);editor.scrollIntoView({block:'nearest'});
 }
 function renderDishes(){
  list.replaceChildren();archivedList.replaceChildren();const active=dishes.filter(d=>!d.archived);statsLine.textContent=`会做 ${active.length} 道菜 · 点一道菜查看或修改组合`;
  if(!active.length)list.append(node('p','把你会做的第一道菜记下来吧。'));
  for(const d of dishes){if(search.value.trim()&&!`${d.name} ${d.ingredients.join(' ')}`.includes(search.value.trim()))continue;
   const row=node('article');row.className='menu-dish-row';const body=btn('',()=>openDish(d));body.className='menu-dish-main';const copy=node('span');copy.append(node('strong',d.name));const ingredients=node('span',d.ingredients.join(' · '));ingredients.className='entry-date';copy.append(ingredients);
   const stat=stats.find(s=>s.dish_id===d.id),meta=node('span',stat?`做过 ${stat.cooked_count} 次 · 最近 ${stat.last_cooked}`:'还没有做饭记录');meta.className='entry-date';copy.append(meta);body.append(copy);row.append(body);
   const actions=node('details');actions.className='entry-more';const more=node('summary','···');more.setAttribute('aria-label',`${d.name}的菜单操作`);actions.append(more);const menu=node('div');menu.className='entry-menu';
   menu.append(btn('编辑菜品',()=>{actions.open=false;openDish(d);}));if(!d.archived)menu.append(btn('记做过一次',()=>{actions.open=false;openLog([d.id]);}));
   const archiveButton=btn(d.archived?'恢复到菜库':'收起菜品',()=>{if(busy||uncertain)return;if(!confirm(d.archived?'恢复这道菜？':'从常用菜库收起？过去的做饭记录会保留。'))return;actions.open=false;void write('menu_dish_write',{p_action:d.archived?'restore':'archive',p_id:d.id,p_version:d.version},()=>{});});menu.append(archiveButton);actions.append(menu);row.append(actions);(d.archived?archivedList:list).append(row);
  }
  archive.hidden=!dishes.some(d=>d.archived);
 }
 const retry=btn('重试上次保存',()=>{void write('',{},()=>{});});retry.hidden=true;retry.setAttribute('data-menu-retry','');
 const historyList=node('div'),pager=node('div');pager.className='inventory-toolbar';
 const before=btn('上一页',()=>{if(!busy&&!uncertain&&page>0){page--;void loadHistory();}}),after=btn('下一页',()=>{if(!busy&&!uncertain){page++;void loadHistory();}}),pageLabel=node('span');pager.append(before,pageLabel,after);history.append(node('p','回看每次做过的菜；历史保留当时的名称和食材组合。'),historyList,pager);
 let historyTurn=0;
 async function loadHistory(){
  const turn=++historyTurn;const {data,error}=await client.from('cooking_logs').select('id,cooked_on,dishes,notes,version').eq('household_id',household).order('cooked_on',{ascending:false}).order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*20,page*20+20);
  if(!valid()||turn!==historyTurn)return;if(error){status.textContent=message(error);return;}
  const logs=(data??[]) as Log[];if(!logs.length&&page>0){page--;await loadHistory();return;}historyList.replaceChildren();if(!logs.length)historyList.append(node('p','还没有做饭记录。'));
  for(const log of logs.slice(0,20)){
   const entry=node('details');entry.className='cooking-entry';const summary=node('summary');summary.append(node('span',log.cooked_on),node('strong',log.dishes.map(d=>d.name).join('、')));entry.append(summary);
   for(const d of log.dishes){entry.append(node('h4',d.name),node('p',d.ingredients.join(' · ')));if(d.notes)entry.append(node('p',d.notes));}if(log.notes)entry.append(node('p',log.notes));
   const remove=btn('删除这次记录',()=>{if(busy||uncertain||!confirm('删除本次做饭记录？菜品库保留，做过次数会随记录更新。'))return;void write('menu_log_write',{p_action:'delete',p_id:log.id,p_version:log.version},()=>{});});entry.append(remove);historyList.append(entry);
  }
  hasMore=logs.length>20;before.disabled=page===0;after.disabled=!hasMore;pageLabel.textContent=`第 ${page+1} 页`;
 }
 async function load(){
  const turn=++sequence;const [dishResult,statResult]=await Promise.all([client.from('dishes').select('id,name,ingredients,notes,version,archived').eq('household_id',household).order('name_key').limit(201),client.rpc('menu_dish_stats',{p_household:household})]);
  if(!valid()||turn!==sequence)return;if(dishResult.error||statResult.error){status.textContent=message(dishResult.error??statResult.error);return;}
  dishes=(dishResult.data??[]) as Dish[];stats=(statResult.data??[]) as Stat[];renderDishes();if(view==='history')await loadHistory();
 }
 search.oninput=renderDishes;library.append(statsLine,search,list,archive);host.append(tabs,tools,status,retry,editor,library,history);switchView('dishes');void load();
 return()=>{alive=false;sequence++;historyTurn++;};
}
