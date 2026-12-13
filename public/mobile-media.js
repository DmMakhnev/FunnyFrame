export function isAppleTouchDevice(nav){return /iPhone|iPad|iPod/.test(nav.userAgent||'')||nav.platform==='MacIntel'&&nav.maxTouchPoints>1;}
export function visibleMediaBounds(viewport,width,height){
 const w=viewport?.width>0?viewport.width:width,h=viewport?.height>0?viewport.height:height;
 return {left:Math.max(0,viewport?.offsetLeft||0)+8,top:Math.max(0,viewport?.offsetTop||0)+8,width:Math.max(1,w-16),height:Math.max(1,h-16)};
}
export function initMobileDownloads(root,nav=navigator){
 if(!isAppleTouchDevice(nav))return;
 // iOS may display an attachment in its native file/share viewer despite
 // `download`. Keep that navigation separate from the live application tab.
 root.addEventListener('click',event=>{
  const link=event.target.closest('a[download]');if(!link||link.getAttribute('aria-disabled')==='true'||link.hasAttribute?.('data-batch-zip')||link.hasAttribute?.('data-managed-download'))return;
  link.target='_blank';link.rel='noopener';
 },true);
}
export function initMediaModal(modal,win=window){
 let saved=null,frame=0;
 const update=()=>{
  frame=0;const open=modal.open&&modal.classList.contains('media-preview');
  if(open&&!saved){
   const body=modal.ownerDocument.body;
   saved={x:win.scrollX,y:win.scrollY,styles:['position','top','left','width','overflow'].map(key=>[key,body.style[key]])};
   Object.assign(body.style,{position:'fixed',top:-saved.y+'px',left:-saved.x+'px',width:'100%',overflow:'hidden'});
  }else if(!open&&saved){
   const previous=saved;saved=null;for(const [key,value] of previous.styles)modal.ownerDocument.body.style[key]=value;
   win.scrollTo(previous.x,previous.y);
  }
  if(!open)return;
  const bounds=visibleMediaBounds(win.visualViewport,win.innerWidth,win.innerHeight);
  for(const [key,value] of Object.entries(bounds))modal.style.setProperty('--media-'+key,value+'px');
 };
 const schedule=()=>{if(!frame)frame=win.requestAnimationFrame(update);};
 new MutationObserver(update).observe(modal,{attributes:true,attributeFilter:['open','class']});
 win.visualViewport?.addEventListener('resize',schedule);win.visualViewport?.addEventListener('scroll',schedule);
 win.addEventListener('resize',schedule);win.addEventListener('pageshow',schedule);win.addEventListener('focus',schedule);modal.addEventListener('close',update);
 update();
}
