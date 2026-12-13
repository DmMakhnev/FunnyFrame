export function collectionPreferences(storage){
 try{const p=JSON.parse(storage.getItem('collection-view')||'{}');return {mode:p.mode==='list'?'list':'tiles',collapsed:p.collapsed===true};}catch{return {mode:'tiles',collapsed:false};}
}
export function collectionViewSwitch(mode='tiles'){
 return `<div class="collection-view-switch" role="group" aria-label="Вид материалов"><button data-collection-view="tiles" aria-label="Плитки" title="Плитки" aria-pressed="${mode!=='list'}"><span aria-hidden="true">▦</span></button><button data-collection-view="list" aria-label="Список" title="Список" aria-pressed="${mode==='list'}"><span aria-hidden="true">☷</span></button></div>`;
}
export function collectionLayout({key,preview='',previewActions='',controls='',actions='',status='',materials='',mode='tiles',collapsed=false,collapsible=true,E=String}){
 return `<section class="collection-layout" data-view="${mode==='list'?'list':'tiles'}" data-preview-collapsed="${collapsed}" aria-label="Просмотр материалов"><div class="collection-preview-pane">${collapsible?`<button class="text-button collection-collapse" data-collection-collapse aria-expanded="${!collapsed}">${collapsed?'Показать предпросмотр':'Свернуть предпросмотр'}</button>`:''}<div class="collection-preview-content">${preview||'<div class="collection-empty">Выберите материал для просмотра</div>'}</div>${previewActions?`<div class="collection-preview-actions">${previewActions}</div>`:''}</div><div class="collection-browser"><div class="collection-controls">${controls}<div class="collection-action-row">${collectionViewSwitch(mode)}${actions}</div>${status}</div><div class="collection-materials" data-collection-scroll="${E(key)}" tabindex="0" aria-label="Материалы · прокручиваемая область">${materials}</div></div></section>`;
}
export function rememberCollections(root,positions){for(const node of root.querySelectorAll('[data-collection-scroll]'))positions.set(node.dataset.collectionScroll,node.scrollTop);}
export function restoreCollections(root,positions){for(const node of root.querySelectorAll('[data-collection-scroll]'))if(positions.has(node.dataset.collectionScroll))node.scrollTop=positions.get(node.dataset.collectionScroll);}
let current=null,frame=0;
export function initCollectionViewport(root){current=root.querySelector('.collection-layout');update();}
function update(){
 frame=0;if(!current?.isConnected)return;
 const height=window.visualViewport?.height||window.innerHeight,nav=document.querySelector('.mobile-nav'),footer=nav&&getComputedStyle(nav).display!=='none'?nav.getBoundingClientRect().height:0;
 const main=current.closest('.collection-page');if(!main)return;
 main.style.setProperty('--collection-viewport',height+'px');main.style.setProperty('--collection-bottom',(footer?footer+6:8)+'px');
}
if(typeof window!=='undefined'){
 const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
 window.addEventListener('resize',schedule);window.visualViewport?.addEventListener('resize',schedule);
}
