const mediaKey=url=>String(url||'').split(/[?#]/)[0];
export function previewVideo(root,url,origin=null){
 const key=mediaKey(url),matches=[...root.querySelectorAll('video[controls]')].filter(v=>mediaKey(v.getAttribute('src'))===key);
 const nearby=origin?.closest('.photo-preview,.library-preview,.template-preview-panel')?.querySelector('video[controls]');
 return matches.includes(nearby)?nearby:matches.find(v=>!v.paused)||matches[0]||null;
}
function snapshot(video){return {time:Number.isFinite(video.currentTime)?video.currentTime:0,playing:!video.paused&&!video.ended,muted:video.muted,volume:video.volume,rate:video.playbackRate};}
function apply(video,state,valid){
 const load=()=>{if(!valid())return;try{video.currentTime=Number.isFinite(video.duration)?Math.min(state.time,video.duration):state.time;video.muted=state.muted;video.volume=state.volume;video.playbackRate=state.rate;}catch{}if(state.playing)Promise.resolve(video.play()).catch(()=>{});};
 if(video.readyState>=1)load();else video.addEventListener('loadedmetadata',load,{once:true});
 return ()=>video.removeEventListener('loadedmetadata',load);
}
export function videoViewerSession(root,modal){
 let active=null,epoch=0;
 return {
  open(source,target){
   this.close(false);const ticket=++epoch;if(!target)return;
   const state=source?snapshot(source):null;for(const video of root.querySelectorAll('video'))if(video!==target)video.pause();
   active={source,target,state,cancel:null};
   if(state)active.cancel=apply(target,state,()=>epoch===ticket&&modal.open&&target.isConnected);
  },
  close(resume=true){
   ++epoch;const current=active,wasPlaying=current?!current.target.paused&&!current.target.ended:false;active=null;
   for(const video of modal.querySelectorAll('video'))video.pause();
   if(!current)return;
   const {target,source,state}=current;
   current.cancel?.();
   if(!source||!state)return;
   const back=source.isConnected?source:previewVideo(root,source.getAttribute('src'));
   if(!back||back===target)return;
   const position=target.readyState>=1?target.currentTime:state.time,ticket=epoch;
   apply(back,{time:position,playing:resume&&(wasPlaying),muted:target.readyState>=1?target.muted:state.muted,volume:target.readyState>=1?target.volume:state.volume,rate:target.readyState>=1?target.playbackRate:state.rate},()=>epoch===ticket&&(!resume||!modal.open)&&back.isConnected);
  }
 };
}
export function singleVideoPlayback(root){
 root.addEventListener('play',event=>{if(event.target.tagName!=='VIDEO')return;for(const video of root.querySelectorAll('video'))if(video!==event.target)video.pause();},true);
}
