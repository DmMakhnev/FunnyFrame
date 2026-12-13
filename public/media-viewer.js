export function fileSize(bytes){
  if(!Number.isFinite(bytes))return 'Размер уточняется';
  const unit=bytes>=1024*1024?1024*1024:bytes>=1024?1024:1;
  return new Intl.NumberFormat('ru-RU',{maximumFractionDigits:unit===1?0:2}).format(bytes/unit)+' '+(unit===1?'Б':unit===1024?'КБ':'МБ');
}
export function imageViewer(a,E,actions=''){return `<div class="image-viewer"><div class="zoom-scroll" tabindex="0" aria-label="Просмотр изображения: колесо или жест двумя пальцами для увеличения"><div class="zoom-stage"><img draggable="false" decoding="async" src="${E(a.preview_url||a.url+(a.url.startsWith('/media/')&&!a.url.includes('?')?'?view=preview':''))}" data-original-src="${E(a.url)}" alt="${E(a.title)}"></div></div><div class="photo-view-tools zoom-tools" role="toolbar" aria-label="Просмотр материала"><button type="button" data-zoom="out" aria-label="Уменьшить изображение" title="Уменьшить">−</button><output aria-live="polite" aria-label="Масштаб изображения">100%</output><button type="button" data-zoom="in" aria-label="Увеличить изображение" title="Увеличить">+</button><button type="button" data-zoom="actual" aria-label="Оригинал в масштабе 100%" title="Оригинал в масштабе 100%">100%</button>${actions}<span class="viewer-source" data-viewer-source role="status">Превью</span></div></div>`;}
export function initViewers(root){
  const states=new WeakMap();
  const init=()=>root.querySelectorAll('.image-viewer').forEach(el=>{
    if(states.has(el))return;const img=el.querySelector('img'),view=el.querySelector('.zoom-scroll'),out=el.querySelector('output');
    const previewSrc=img.getAttribute('src');
    const autoOriginal=window.matchMedia('(pointer: fine)').matches;
    const s={fit:1,zoom:1,width:0,height:0,originalRequested:false,upgrading:false,originalLoaded:false,actualRequested:false,points:new Map(),distance:0,frame:0,pending:null};states.set(el,s);
    const sourceState=(text,title='')=>{const elSource=el.querySelector('[data-viewer-source]');if(elSource&&elSource.textContent!==text)elSource.textContent=text;if(elSource)elSource.title=title||text;};
    const loadOriginal=()=>{const original=img.dataset.originalSrc;if(s.originalRequested||!original||img.getAttribute('src')===original)return;s.originalRequested=true;s.upgrading=true;sourceState('Загрузка…','Загружаем оригинал для подробного просмотра');img.src=original;};
    const paint=(zoom,cx=view.clientWidth/2,cy=view.clientHeight/2)=>{
      const old=s.fit*s.zoom,next=s.fit*Math.max(1,Math.min(12,zoom)),x=(view.scrollLeft+cx)/old,y=(view.scrollTop+cy)/old;
      s.zoom=next/s.fit;img.style.width=(s.width||img.naturalWidth)*next+'px';img.style.height=(s.height||img.naturalHeight)*next+'px';if(autoOriginal&&s.zoom>1.5&&!s.points.size)loadOriginal();
      view.scrollLeft=x*next-cx;view.scrollTop=y*next-cy;const text=Math.round(next*100)+'%';if(out.textContent!==text)out.textContent=text;
      el.querySelector('[data-zoom="out"]').disabled=s.zoom<=1;el.querySelector('[data-zoom="in"]').disabled=s.zoom>=12;
    };
    const fit=()=>{if(!img.naturalWidth||!view.clientWidth||!view.clientHeight)return;s.width=img.naturalWidth;s.height=img.naturalHeight;s.fit=Math.min(1,view.clientWidth/img.naturalWidth,view.clientHeight/img.naturalHeight);s.zoom=1;paint(1);view.scrollTop=0;view.scrollLeft=0;};
    img.addEventListener('error',()=>{if(s.upgrading){s.upgrading=false;s.originalRequested=false;s.actualRequested=false;sourceState('Не загружен','Оригинал не загружен. Нажмите 100%, чтобы повторить, или скачайте файл.');img.src=previewSrc;}});
    img.addEventListener('load',()=>{if(s.upgrading&&s.width){s.fit*=s.width/img.naturalWidth;s.width=img.naturalWidth;s.height=img.naturalHeight;s.upgrading=false;s.originalLoaded=true;sourceState('Оригинал',img.naturalWidth+' × '+img.naturalHeight+' px');paint(s.actualRequested?1/s.fit:s.zoom);s.actualRequested=false;}else{fit();if(img.getAttribute('src')===img.dataset.originalSrc){s.originalLoaded=true;sourceState('Оригинал',img.naturalWidth+' × '+img.naturalHeight+' px');}}});if(img.complete)fit();
    el.addEventListener('click',e=>{const b=e.target.closest('[data-zoom]');if(b){if(b.dataset.zoom==='actual'){s.actualRequested=true;if(s.originalLoaded){paint(1/s.fit);s.actualRequested=false;}else loadOriginal();}else if(b.dataset.zoom==='fit')fit();else paint(s.zoom*(b.dataset.zoom==='in'?1.5:1/1.5));}});
    view.addEventListener('wheel',e=>{e.preventDefault();const r=view.getBoundingClientRect();paint(s.zoom*Math.exp(-e.deltaY*0.002),e.clientX-r.left,e.clientY-r.top);},{passive:false});
    view.addEventListener('dblclick',()=>s.zoom>1?fit():paint(2));
    view.addEventListener('keydown',e=>{if(['+','=','-','0'].includes(e.key)){e.preventDefault();e.key==='0'?fit():paint(s.zoom*(e.key==='-'?1/1.5:1.5));}});
    const distance=()=>{const p=[...s.points.values()];return p.length===2?Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y):0;};
    view.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==0)return;s.points.set(e.pointerId,{x:e.clientX,y:e.clientY});try{view.setPointerCapture(e.pointerId);}catch{}s.distance=distance();});
    view.addEventListener('pointermove',e=>{const previous=s.points.get(e.pointerId);if(!previous)return;s.points.set(e.pointerId,{x:e.clientX,y:e.clientY});const d=distance();if(d&&s.distance){s.pending=(s.pending??s.zoom)*d/s.distance;if(!s.frame)s.frame=requestAnimationFrame(()=>{s.frame=0;const zoom=s.pending;s.pending=null;paint(zoom);});s.distance=d;}else if(s.points.size===1){view.scrollLeft-=e.clientX-previous.x;view.scrollTop-=e.clientY-previous.y;}});
    const release=e=>{s.points.delete(e.pointerId);s.distance=distance();};view.addEventListener('pointerup',release);view.addEventListener('pointercancel',release);view.addEventListener('lostpointercapture',release);
    const clearPointers=()=>{s.points.clear();s.distance=0;};window.addEventListener('blur',clearPointers);const onVisibility=()=>{if(document.hidden)clearPointers();};document.addEventListener('visibilitychange',onVisibility);
    let width=0,height=0;const resize=new ResizeObserver(()=>{const r=view.getBoundingClientRect();if(Math.abs(r.width-width)>1||Math.abs(r.height-height)>1){width=r.width;height=r.height;if(s.zoom<=1.01)fit();else paint(s.zoom);}});resize.observe(view);el._dispose=()=>{resize.disconnect();if(s.frame)cancelAnimationFrame(s.frame);window.removeEventListener('blur',clearPointers);document.removeEventListener('visibilitychange',onVisibility);};
  });
  new MutationObserver((records)=>{for(const record of records)for(const n of record.removedNodes)if(n.nodeType===1){n._dispose?.();n.querySelectorAll?.('.image-viewer').forEach(v=>v._dispose?.());}init();}).observe(root,{childList:true,subtree:true});init();
}
