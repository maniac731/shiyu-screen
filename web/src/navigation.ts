export type KitchenPage='entry'|'inventory'|'menu'|'account'|'photos';
type MainPage=Exclude<KitchenPage,'photos'>;
const labels:Record<KitchenPage,string>={entry:'记账',inventory:'库存',menu:'菜单',account:'设置',photos:'照片管理'};
const icons:Record<MainPage,string>={entry:'M4 4h16v13H9l-5 4z M8 8h8 M8 12h5',inventory:'M4 7h16v14H4z M3 3h18v4H3z M9 11h6',menu:'M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h5',account:'M20 21a8 8 0 0 0-16 0 M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8'};
// Keep mounted feature state while navigation only changes visibility and history.
export function mountKitchenNavigation(app:HTMLElement,heading:HTMLElement,panels:Record<KitchenPage,HTMLElement>){
 const order:MainPage[]=['entry','inventory','menu','account'];const buttons={} as Record<MainPage,HTMLButtonElement>;
 const positions:Record<KitchenPage,number>={entry:0,inventory:0,menu:0,account:0,photos:0};let active:KitchenPage='entry';
 const nav=document.createElement('nav');nav.className='bottom-nav';nav.setAttribute('role','tablist');nav.setAttribute('aria-label','主要功能');
 function show(page:KitchenPage,push=false){
  positions[active]=window.scrollY;active=page;
  for(const name of Object.keys(panels) as KitchenPage[])panels[name].hidden=name!==page;
  for(const name of order){const selected=name===(page==='photos'?'account':page);buttons[name].setAttribute('aria-selected',String(selected));buttons[name].tabIndex=selected?0:-1;}
  heading.textContent=labels[page];if(push){const url=new URL(location.href);url.searchParams.set('tab',page);history.pushState(null,'',url);}window.scrollTo(0,positions[page]);
 }
 for(const page of order){
  const panel=panels[page];panel.id=`page-${page}`;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',`tab-${page}`);
  const b=document.createElement('button');b.type='button';b.id=`tab-${page}`;b.setAttribute('role','tab');b.setAttribute('aria-controls',panel.id);b.onclick=()=>show(page,true);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',icons[page]);svg.append(path);b.append(svg,labels[page]);buttons[page]=b;nav.append(b);
  b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const i=order.indexOf(page),next=e.key==='Home'?0:e.key==='End'?order.length-1:(i+(e.key==='ArrowRight'?1:order.length-1))%order.length;show(order[next],true);buttons[order[next]].focus();};
 }
 const photoLink=document.createElement('button');photoLink.type='button';photoLink.className='settings-link';photoLink.textContent='照片管理 ›';photoLink.onclick=()=>show('photos',true);panels.account.prepend(photoLink);
 const back=document.createElement('button');back.type='button';back.className='secondary';back.textContent='‹ 返回设置';back.onclick=()=>show('account',true);panels.photos.prepend(back);panels.photos.setAttribute('aria-label','照片管理');
 function restore(){let requested=new URLSearchParams(location.search).get('tab');try{if(!requested&&sessionStorage.getItem('shiyu.pending-device-bind'))requested='account';}catch{/* optional storage */}show(requested==='inventory'||requested==='menu'||requested==='account'||requested==='photos'?requested:'entry');}
 app.append(nav);restore();window.addEventListener('popstate',restore);
 return()=>{nav.remove();photoLink.remove();back.remove();window.removeEventListener('popstate',restore);};
}
