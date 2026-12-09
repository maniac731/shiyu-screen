// Shared viewport overlay. Preserve both document and nested ledger positions.
export function openDialog(_host:HTMLElement,title:string,blocked:()=>boolean,onClosed:()=>void=()=>{}){
 const dialog=document.createElement('dialog');dialog.className='cooking-dialog';dialog.setAttribute('aria-label',title);
 const header=document.createElement('header'),heading=document.createElement('h3'),button=document.createElement('button'),body=document.createElement('div');heading.textContent=title;button.type='button';button.textContent='关闭';button.dataset.retry='';button.autofocus=true;button.setAttribute('aria-label','关闭详情');body.className='cooking-dialog-body';header.append(heading,button);dialog.append(header,body);
 const x=window.scrollX,y=window.scrollY,focus=document.activeElement as HTMLElement|null;
 const positions=Array.from(document.querySelectorAll<HTMLElement>('.inventory-scroll')).map(el=>({el,top:el.scrollTop,left:el.scrollLeft}));
 const overflow=document.body.style.overflow,htmlOverflow=document.documentElement.style.overflow;let closed=false;
 const restore=()=>{window.scrollTo({left:x,top:y,behavior:'instant'});for(const p of positions){p.el.scrollTop=p.top;p.el.scrollLeft=p.left;}};
 const close=()=>{if(closed)return;closed=true;try{onClosed();}finally{dialog.close();dialog.remove();document.body.style.overflow=overflow;document.documentElement.style.overflow=htmlOverflow;if(focus?.isConnected)focus.focus({preventScroll:true});restore();}};
 button.onclick=()=>{if(!blocked())close();};dialog.addEventListener('cancel',e=>{e.preventDefault();if(!blocked())close();});dialog.addEventListener('close',close);
 dialog.onclick=e=>{const r=dialog.getBoundingClientRect();if(e.target===dialog&&!blocked()&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))close();};
 // The shared composer can be visible while its menu host is hidden.
 // A modal must live outside hidden tab ancestors or it locks an invisible page.
 document.body.append(dialog);
 try{dialog.showModal();document.documentElement.style.overflow='hidden';button.focus({preventScroll:true});restore();}
 catch(error){dialog.remove();document.documentElement.style.overflow=htmlOverflow;throw error;}
 return{body,close};
}
