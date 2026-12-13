export function videoSource(url,full=false){return url&&(url.startsWith('/media/')||url.startsWith('/api/templates/'))?url.split(/[?#]/)[0]+'?view='+(full?'stream':'playback'):url;}
export function optimizeMedia(root){
 for(const img of root.querySelectorAll('img[src^="/media/"]')){
  if(img.closest('.media-fullscreen')||root.id==='modal'&&img.closest('.image-viewer'))continue;
  const src=img.getAttribute('src');if(src.includes('?'))continue;
  const preview=img.closest('.process-media,.assembly-stage,.wide-image,.image-viewer');
  img.src=src+'?view='+(preview?'preview':'thumb');img.decoding='async';
  if(!preview)img.loading='lazy';
 }
 for(const video of root.querySelectorAll('video[src^="/media/"][controls]')){const src=video.getAttribute('src'),base=src.split(/[?#]/)[0];const target=videoSource(src,src.includes('view=stream'));if(src!==target)video.src=target;if(video.preload!=='auto')video.preload='auto';if(video.getAttribute('poster')!==base+'?view=thumb')video.poster=base+'?view=thumb';}
 for(const video of root.querySelectorAll('video[src^="/media/"]:not([controls])')){
  const img=document.createElement('img');img.src=video.getAttribute('src').split(/[?#]/)[0]+'?view=thumb';img.alt=video.getAttribute('aria-label')||'Анимация';img.className=video.className;img.loading='lazy';img.decoding='async';video.replaceWith(img);
 }
}

export function previewIdentity(root){const area=root.querySelector('.photo-preview .process-media');if(!area)return null;return {area,key:[...area.querySelectorAll('img,video')].map(e=>e.tagName+':'+e.getAttribute('src').split('?')[0]).join('|')};}
export function retainPreview(previous,root){if(!previous?.key)return;const next=previewIdentity(root);if(next?.key!==previous.key)return;for(const tag of ['img','video','button']){const oldNodes=previous.area.querySelectorAll(tag),newNodes=next.area.querySelectorAll(tag);oldNodes.forEach((node,i)=>{const fresh=newNodes[i];if(!fresh)return;for(const name of ['alt','aria-label','title']){const value=fresh.getAttribute(name);if(value===null)node.removeAttribute(name);else node.setAttribute(name,value);}});}next.area.replaceWith(previous.area);}

// Template contents are inert: media URLs are reduced before the browser can
// start fetching every original in a newly rendered gallery.
export function renderMediaMarkup(root,markup,previous=null){
 const template=document.createElement('template');template.innerHTML=markup;
 optimizeMedia(template.content);retainPreview(previous,template.content);
 root.replaceChildren(template.content);
}
