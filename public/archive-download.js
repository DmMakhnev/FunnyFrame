import {fileSize} from './media-viewer.js';
import {isAppleTouchDevice} from './mobile-media.js';
export async function receiveArchive(url,{fetcher=fetch,signal,onProgress=()=>{}}={}){
 const response=await fetcher(url,{credentials:'same-origin',signal,cache:'no-store'});
 if(!response.ok){let message='Не удалось загрузить архив';try{message=(await response.json()).error||message;}catch{}throw Error(String(message));}
 if(!response.headers.get('content-type')?.includes('application/zip'))throw Error('Сервер не вернул ZIP. Войдите в приложение и повторите загрузку.');
 const size=Number(response.headers.get('content-length')),total=Number.isSafeInteger(size)&&size>0?size:null,chunks=[];let received=0;
 onProgress({received,total});
 if(response.body?.getReader){const reader=response.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;if(signal?.aborted)throw new DOMException('Aborted','AbortError');chunks.push(value);received+=value.byteLength;onProgress({received,total});}}finally{reader.releaseLock();}}
 else{const bytes=await response.arrayBuffer();chunks.push(bytes);received=bytes.byteLength;onProgress({received,total});}
 if(signal?.aborted)throw new DOMException('Aborted','AbortError');
 if(total!==null&&received!==total)throw Error('Архив получен не полностью. Повторите загрузку.');
 const name=/filename="(FunnyFrame-(?:results|all-materials)\.zip)"/.exec(response.headers.get('content-disposition')||'')?.[1]||'FunnyFrame-results.zip';
 return {blob:new Blob(chunks,{type:'application/zip'}),name,bytes:received};
}
export class ArchiveDownload {
 constructor({fetcher=fetch,onChange=()=>{}}={}){this.fetcher=fetcher;this.onChange=onChange;this.phase='idle';this.version=0;}
 changed(){this.onChange(this);}
 start(url){
  if(this.phase==='loading')return this.pending;
  if(this.phase==='ready'&&this.url===url)return Promise.resolve(this.file);
  this.controller?.abort();const version=++this.version;this.controller=new AbortController();this.url=url;this.phase='loading';this.file=null;this.error='';this.received=0;this.total=null;this.changed();
  this.pending=receiveArchive(url,{fetcher:this.fetcher,signal:this.controller.signal,onProgress:progress=>{if(version!==this.version)return;Object.assign(this,progress);this.changed();}}).then(file=>{if(version!==this.version)return null;this.file=file;this.phase='ready';this.changed();return file;}).catch(error=>{if(version!==this.version)return null;this.phase=error.name==='AbortError'?'cancelled':'error';this.error=error.message;this.changed();return null;});return this.pending;
 }
 cancel(){if(this.phase!=='loading')return;this.version++;this.controller.abort();this.phase='cancelled';this.changed();}
 reset(){this.version++;this.controller?.abort();this.phase='idle';this.file=null;this.changed();}
}
export function canShareArchive(nav,file){try{return typeof nav.share==='function'&&typeof nav.canShare==='function'&&nav.canShare({files:[file]});}catch{return false;}}
export function createArchiveDownloads(doc=document,win=window,nav=navigator){
 let panel=null,url=null,handedOff=false,forceBrowser=false,lastPaint=0;
 const release=(immediate=false)=>{if(url){const old=url;url=null;handedOff&&!immediate?win.setTimeout(()=>URL.revokeObjectURL(old),600000):URL.revokeObjectURL(old);}handedOff=false;};
 const close=(immediate=false)=>{release(immediate);model.reset();panel?.remove();panel=null;};
 const ensure=()=>{if(panel)return;panel=doc.createElement('section');panel.className='archive-download-panel';panel.setAttribute('role','region');panel.setAttribute('aria-label','Загрузка ZIP');panel.innerHTML='<strong>Загрузка ZIP</strong><p data-archive-status role="status" aria-live="polite"></p><progress aria-label="Прогресс загрузки ZIP" max="100"></progress><div class="archive-download-actions"><button type="button" class="button" data-archive-save>Сохранить ZIP</button><button type="button" class="button secondary" data-archive-retry>Повторить загрузку</button><button type="button" class="text-button" data-archive-cancel>Отменить</button><button type="button" class="text-button" data-archive-close>Закрыть</button></div>';doc.body.append(panel);
 panel.addEventListener('click',event=>{event.stopPropagation();const button=event.target.closest('button');if(!button)return;if(button.hasAttribute('data-archive-cancel'))model.cancel();else if(button.hasAttribute('data-archive-close'))close();else if(button.hasAttribute('data-archive-retry'))model.start(model.url);else if(button.hasAttribute('data-archive-save'))save();});};
 const message=text=>{ensure();panel.querySelector('[data-archive-status]').textContent=text;};
 const paint=()=>{if(model.phase==='idle')return;ensure();const ready=model.phase==='ready',loading=model.phase==='loading',progress=panel.querySelector('progress');progress.hidden=!loading&&!ready;
  if(model.total)progress.value=Math.min(100,model.received/model.total*100);else progress.removeAttribute('value');if(ready)progress.value=100;
  panel.querySelector('[data-archive-save]').hidden=!ready;panel.querySelector('[data-archive-save]').textContent=forceBrowser?'Сохранить через браузер':'Сохранить ZIP';panel.querySelector('[data-archive-retry]').hidden=!['error','cancelled'].includes(model.phase);panel.querySelector('[data-archive-cancel]').hidden=!loading;panel.querySelector('[data-archive-close]').hidden=loading;
  if(loading)message(model.total?'Загружаем ZIP: '+Math.floor(model.received/model.total*100)+'% · '+fileSize(model.received)+' из '+fileSize(model.total):model.received?'Загружаем ZIP: '+fileSize(model.received):'Подготавливаем архив…');
  else if(ready)message('Архив готов · '+fileSize(model.file.bytes)+'. Нажмите «Сохранить ZIP».');else message(model.phase==='cancelled'?'Загрузка отменена.':model.error||'Не удалось загрузить архив');
 };
 const model=new ArchiveDownload({onChange:()=>{const stamp=Date.now();if(model.phase==='loading'&&model.received&&stamp-lastPaint<150)return;lastPaint=stamp;paint();}});
 function save(){
  if(model.phase!=='ready'||!model.file)return;
  const file=new File([model.file.blob],model.file.name,{type:'application/zip'}),button=panel.querySelector('[data-archive-save]');
  if(!forceBrowser&&(isAppleTouchDevice(nav)||/Android/.test(nav.userAgent||''))&&canShareArchive(nav,file)){
   const ticket=model.version,valid=()=>model.version===ticket&&model.phase==='ready'&&panel?.isConnected;button.disabled=true;message('Открываем меню сохранения…');
   // Called directly from this click: opening the device sheet requires user activation.
   try{Promise.resolve(nav.share({files:[file],title:model.file.name})).then(()=>{if(valid())message('Файл передан меню сохранения. Загрузка повторно не требуется.');}).catch(error=>{if(!valid())return;if(error.name==='AbortError')message('Сохранение отменено. Архив готов — можно сохранить ещё раз.');else{forceBrowser=true;button.textContent='Сохранить через браузер';message('Системное сохранение недоступно. Архив готов — сохраните через браузер.');}}).finally(()=>{button.disabled=false;});}catch{forceBrowser=true;button.disabled=false;button.textContent='Сохранить через браузер';message('Архив готов. Используйте сохранение через браузер.');}return;
  }
  url ||= URL.createObjectURL(model.file.blob);handedOff=true;
  if(isAppleTouchDevice(nav)){
   const query=new URLSearchParams({file:url,name:model.file.name});win.open('/download-archive.html#'+query.toString(),'_blank','noopener');message('Открыта вкладка сохранения. Funny Frame остаётся в исходной вкладке.');
  }else{
   const link=doc.createElement('a');link.href=url;link.download=model.file.name;link.dataset.managedDownload='true';doc.body.append(link);link.click();link.remove();message('Файл передан браузеру. Проверьте загрузки.');
  }
 }
 win.addEventListener('pagehide',()=>{model.cancel();release();});
 return {start(link){if(model.phase==='loading'){ensure();message('Загрузка уже идёт · '+fileSize(model.received)+(model.total?' из '+fileSize(model.total):'')+'. Дождитесь окончания или отмените её.');return;}const target=new URL(link.href,win.location.href);if(target.origin!==win.location.origin||!/^\/api\/photo-batches\/[a-f0-9]{32}\/download$/.test(target.pathname))return;
 if(model.phase==='ready'&&model.url===target.href){ensure();paint();return;}release();forceBrowser=false;return model.start(target.href);},close};
}
