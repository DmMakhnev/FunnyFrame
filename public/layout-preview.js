// Keep one live app inside a resizable viewport: switching never reloads a draft.
const url=new URL(location.href);
if(document.readyState==='loading')await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
if(url.searchParams.get('embedded')==='1'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.searchParams.get('preview')!=='1'){
  await import('./app.js');
}else{
  const sizes={auto:null,phone:390,tablet:820,desktop:1280};
  let selected='auto';
  try{const saved=localStorage.getItem('workshop-layout');if(saved in sizes)selected=saved;}catch{}
  const style=document.createElement('link');style.rel='stylesheet';style.href='/layout-preview.css';document.head.append(style);
  document.body.classList.add('layout-preview');
  document.querySelector('#app').innerHTML=`<div class="layout-toolbar" role="group" aria-label="Раскладка интерфейса"><span>Экран</span><button data-layout="auto">Авто</button><button data-layout="phone">Телефон</button><button data-layout="tablet">Планшет</button><button data-layout="desktop">Компьютер</button><output aria-live="polite"></output></div><div class="layout-stage"><div class="layout-viewport"><div class="layout-device"><iframe title="Творческая мастерская" allow="microphone; clipboard-write"></iframe></div></div></div>`;
  const frame=document.querySelector('iframe'),stage=document.querySelector('.layout-stage'),viewport=document.querySelector('.layout-viewport'),device=document.querySelector('.layout-device');
  function fit(){
    const phone=selected==='phone';
    const scale=phone?Math.min(1,Math.max(1,stage.clientWidth-32)/414,Math.max(1,stage.clientHeight-32)/868):1;
    viewport.style.width=phone?414*scale+'px':sizes[selected]?sizes[selected]+'px':'100%';
    viewport.style.height=phone?868*scale+'px':'100%';
    device.style.transform=phone?`scale(${scale})`:'';
    document.querySelector('.layout-toolbar output').textContent=phone?`390 × 844 px · ${Math.round(scale*100)}%`:sizes[selected]?sizes[selected]+' px':'По ширине окна';
  }
  function apply(){
    stage.dataset.layout=selected;
    fit();
    document.querySelectorAll('[data-layout]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.layout===selected)));
    try{localStorage.setItem('workshop-layout',selected);}catch{}
  }
  document.querySelector('.layout-toolbar').addEventListener('click',event=>{
    const button=event.target.closest('button[data-layout]');if(!button)return;
    selected=button.dataset.layout;apply();
  });
  new ResizeObserver(fit).observe(stage);
  url.searchParams.set('embedded','1');frame.src=url.href;
  frame.addEventListener('load',()=>{
    // Preserve direct links to unfinished scenes and character cards on refresh.
    const sync=()=>{const outer=new URL(location.href);outer.hash=frame.contentWindow.location.hash;history.replaceState(null,'',outer);};
    frame.contentWindow.addEventListener('hashchange',sync);
    const original=frame.contentWindow.history.replaceState.bind(frame.contentWindow.history);
    frame.contentWindow.history.replaceState=(...args)=>{original(...args);sync();};
    sync();
  });
  window.addEventListener('hashchange',()=>{
    if(frame.contentWindow.location.hash!==location.hash)frame.contentWindow.location.hash=location.hash;
  });
  apply();
}
