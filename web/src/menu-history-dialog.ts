type DishSnapshot={name:string;ingredients:string[];notes?:string;ingredient_defaults?:{name:string;quantity:number|null;unit:string|null}[]};
export type CookingLog={id:string;cooked_on:string;dishes:DishSnapshot[];notes:string;version:number;inventory_changes?:{name:string;unit:string;before:number|null;after:number|null;action:string}[]};
export function openCookingLog(host:HTMLElement,log:CookingLog,blocked:()=>boolean,onDelete:(close:()=>void)=>void){
 const dialog=document.createElement('dialog');dialog.className='cooking-dialog';dialog.setAttribute('aria-label','做饭记录详情');
 const heading=document.createElement('header'),title=document.createElement('h3'),closeButton=document.createElement('button');title.textContent=`${log.cooked_on} · 做饭记录`;closeButton.type='button';closeButton.dataset.retry='';closeButton.textContent='关闭';closeButton.setAttribute('aria-label','关闭做饭记录详情');heading.append(title,closeButton);
 const body=document.createElement('div');body.className='cooking-dialog-body';
 const text=(tag:'h4'|'p',value:string)=>{const el=document.createElement(tag);el.textContent=value;body.append(el);};
 for(const dish of log.dishes){text('h4',dish.name);const recipe=dish.ingredient_defaults?.map(i=>`${i.name}${i.quantity==null?'':` ${i.quantity}${i.unit??''}`}`).join(' · ')??dish.ingredients.join(' · ');if(recipe)text('p',recipe);if(dish.notes)text('p',dish.notes);}
 if(log.inventory_changes?.length){text('h4','本次库存变动');for(const item of log.inventory_changes)text('p',`${item.name} ${item.before??0} → ${item.action==='delete'?'移除':item.after} ${item.unit}`);}
 if(log.notes)text('p',log.notes);
 const remove=document.createElement('button');remove.type='button';remove.className='cooking-delete';remove.textContent='删除这次记录';body.append(remove);
 const close=()=>{dialog.close();dialog.remove();};closeButton.onclick=()=>{if(!blocked())close();};
 dialog.addEventListener('cancel',e=>{if(blocked())e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove());
 dialog.addEventListener('click',e=>{const r=dialog.getBoundingClientRect();if(e.target===dialog&&!blocked()&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))close();});
 remove.onclick=()=>{if(!blocked()&&confirm('删除这次做饭记录？菜库和已经发生的库存变动不会恢复。'))onDelete(close);};
 dialog.append(heading,body);host.append(dialog);dialog.showModal();return close;
}
