import {fileSize} from './media-viewer.js';
const modes=new Map(),pending=new Map();
export function batchDownloadTools(id,E,I){
 const mode=modes.get(id)||'results';
 return `<div class="batch-download-tools" data-batch-export="${E(id)}" data-export-mode="${mode}" role="toolbar" aria-label="Результаты пакета"><details class="material-info material-info-popover"><summary aria-label="Информация о файлах пакета" title="Информация о файлах пакета">ⓘ</summary><p class="material-facts" aria-live="polite">Считаем файлы…</p></details><details class="batch-export-menu"><summary aria-label="Скачать пакет" title="Скачать пакет">${I('download')}</summary><div class="batch-export-options"><strong>Состав ZIP</strong>${[['results','Итоговые результаты'],['all','Все материалы пакета']].map(([value,label])=>`<label><input type="radio" name="export-${E(id)}" data-batch-export-mode value="${value}" ${mode===value?'checked':''}>${label}</label>`).join('')}<span data-export-size aria-live="polite">Считаем файлы…</span><a class="button" data-batch-zip aria-disabled="true" download href="/api/photo-batches/${E(id)}/download?contents=${mode}" aria-label="Скачать ZIP">Скачать ZIP</a></div></details></div>`;
}
export function changeBatchExportMode(input,root,api){
 const node=input.closest('[data-batch-export]'),mode=input.value;if(!node||!['results','all'].includes(mode))return;
 modes.set(node.dataset.batchExport,mode);node.dataset.exportMode=mode;
 node.querySelector('[data-batch-zip]').setAttribute('aria-disabled','true');
 return loadBatchExportInfo(root,api);
}
export async function loadBatchExportInfo(root,api){
 await Promise.all([...root.querySelectorAll('[data-batch-export]')].map(async node=>{
  const id=node.dataset.batchExport,mode=node.dataset.exportMode||'results',key=id+':'+mode;
  try{
   if(!pending.has(key))pending.set(key,api('/api/photo-batches/'+id+'/download-info?contents='+mode).finally(()=>pending.delete(key)));
   const info=await pending.get(key);if(!node.isConnected||node.dataset.exportMode!==mode)return;
   const text=`Файлов: ${info.files} · ${fileSize(info.bytes)}`;node.querySelector('.material-facts').textContent=text;node.querySelector('[data-export-size]').textContent=text;
   const link=node.querySelector('[data-batch-zip]');link.href='/api/photo-batches/'+id+'/download?contents='+mode;link.setAttribute('aria-disabled',String(!info.files));
   const label=info.files?`Скачать ${mode==='all'?'все материалы':'готовые результаты'} · файлов: ${info.files} · ZIP`:'Нет доступных файлов';link.title=label;link.setAttribute('aria-label',label);
  }catch{if(node.isConnected&&node.dataset.exportMode===mode)for(const el of node.querySelectorAll('.material-facts,[data-export-size]'))el.textContent='Не удалось загрузить информацию. Откройте пакет повторно.';}
 }));
}

export function positionBatchExportMenu(details){
 if(!details.open)return;const menu=details.querySelector('.batch-export-options'),anchor=details.querySelector('summary').getBoundingClientRect(),width=menu.getBoundingClientRect().width,height=menu.getBoundingClientRect().height,v=window.visualViewport,left=v?.offsetLeft||0,top=v?.offsetTop||0,w=v?.width||innerWidth,h=v?.height||innerHeight;
 menu.style.left=Math.max(left+12,Math.min(anchor.left+anchor.width/2-width/2,left+w-width-12))+'px';
 menu.style.top=Math.max(top+12,Math.min(anchor.top-height-8,top+h-height-12))+'px';
}

if(typeof window!=='undefined'){
 const reposition=()=>document.querySelectorAll('.batch-export-menu[open]').forEach(positionBatchExportMenu);
 window.addEventListener('resize',reposition);window.visualViewport?.addEventListener('resize',reposition);
}

export function closeBatchExportMenu(link){
 if(!link?.matches('[data-batch-zip]')||link.getAttribute('aria-disabled')==='true')return false;
 const menu=link.closest('.batch-export-menu');if(menu)menu.open=false;return true;
}
