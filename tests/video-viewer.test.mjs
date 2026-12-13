import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewVideo,videoViewerSession,singleVideoPlayback} from '../public/video-viewer.js';
function video(url,{time=0,playing=false,ready=4,muted=false}={}){const events=new Map();return {tagName:'VIDEO',isConnected:true,readyState:ready,currentTime:time,duration:20,paused:!playing,ended:false,volume:.4,muted,playbackRate:1.25,plays:0,getAttribute:()=>url,play(){this.paused=false;this.plays++;return Promise.resolve();},pause(){this.paused=true;},addEventListener(k,fn){events.set(k,fn);},removeEventListener(k,fn){if(events.get(k)===fn)events.delete(k);},emit(k){events.get(k)?.();}};}
test('expanded playback continues at the preview position and closing returns one player to that position',()=>{
 const source=video('/media/a?view=playback',{time:6,playing:true}),other=video('/media/b',{playing:true}),target=video('/media/a?view=playback');
 const root={querySelectorAll:()=>[source,other,target]},modal={open:true,querySelectorAll:()=>[target]},session=videoViewerSession(root,modal);
 session.open(source,target);assert.equal(source.paused,true);assert.equal(other.paused,true);assert.equal(target.paused,false);assert.equal(target.currentTime,6);assert.equal(target.volume,.4);assert.equal(target.playbackRate,1.25);
 target.currentTime=11;target.muted=true;modal.open=false;session.close();assert.equal(target.paused,true);assert.equal(source.paused,false);assert.equal(source.currentTime,11);assert.equal(source.muted,true);assert.equal(other.paused,true);
});
test('paused preview remains paused and late metadata cannot start a dismissed viewer',()=>{
 const source=video('/media/a',{time:7}),target=video('/media/a',{ready:0}),root={querySelectorAll:()=>[source,target]},modal={open:true,querySelectorAll:()=>[target]},session=videoViewerSession(root,modal);
 session.open(source,target);target.readyState=1;target.emit('loadedmetadata');assert.equal(target.currentTime,7);assert.equal(target.paused,true);
 source.paused=false;target.readyState=0;session.open(source,target);modal.open=false;session.close();target.emit('loadedmetadata');assert.equal(target.plays,0);assert.equal(target.paused,true);
});
test('a play event pauses other visible or hidden video elements and source lookup matches only the selected file',()=>{
 const a=video('/media/a?view=playback'),b=video('/media/b?view=playback',{playing:true});let handler;const root={querySelectorAll:()=>[a,b],addEventListener:(name,fn,capture)=>{assert.equal(name,'play');assert.equal(capture,true);handler=fn;}};singleVideoPlayback(root);a.paused=false;handler({target:a});assert.equal(b.paused,true);assert.equal(a.paused,false);assert.equal(previewVideo(root,'/media/b?view=stream'),b);assert.equal(previewVideo(root,'/media/missing'),null);
});
