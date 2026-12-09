import {formatQuantity} from './quantity.mjs';
import {openDialog} from './ui-dialog';
type DishSnapshot={name:string;ingredients:string[];notes?:string;ingredient_defaults?:{name:string;quantity:number|null;unit:string|null}[]};
export type CookingLog={id:string;cooked_on:string;dishes:DishSnapshot[];notes:string;version:number;inventory_changes?:{name:string;unit:string;before:number|null;after:number|null;action:string}[]};
export function openCookingLog(host:HTMLElement,log:CookingLog,blocked:()=>boolean,onDelete:(close:()=>void)=>void){
 const {body,close}=openDialog(host,`${log.cooked_on} · 做饭记录`,blocked);
 const text=(tag:'h4'|'p',value:string)=>{const el=document.createElement(tag);el.textContent=value;body.append(el);};
 for(const dish of log.dishes){text('h4',dish.name);const recipe=dish.ingredient_defaults?.map(i=>`${i.name}${i.quantity==null?'':` ${formatQuantity(i.quantity)}${i.unit??''}`}`).join(' · ')??dish.ingredients.join(' · ');if(recipe)text('p',recipe);if(dish.notes)text('p',dish.notes);}
 if(log.inventory_changes?.length){text('h4','本次库存变动');for(const item of log.inventory_changes)text('p',`${item.name} ${formatQuantity(item.before??0)} → ${item.action==='delete'?'移除':formatQuantity(item.after)} ${item.unit}`);}
 if(log.notes)text('p',log.notes);
 const remove=document.createElement('button');remove.type='button';remove.className='cooking-delete';remove.textContent='删除这次记录';body.append(remove);
 remove.onclick=()=>{if(!blocked()&&confirm('删除这次做饭记录？菜库和已经发生的库存变动不会恢复。'))onDelete(close);};
 return close;
}
