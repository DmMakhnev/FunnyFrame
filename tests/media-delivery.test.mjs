import {test} from 'node:test';
import assert from 'node:assert/strict';
import {retainPreview,optimizeMedia} from '../public/media-delivery.js';
test('renaming updates retained preview labels without replacing its loaded media',()=>{
 const node=(attrs={})=>({attrs:{...attrs},getAttribute(k){return this.attrs[k]??null;},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];}});
 const oldImage=node({src:'/media/a?view=preview',alt:'Old'}),freshImage=node({src:'/media/a?view=preview',alt:'New'});oldImage.tagName=freshImage.tagName='IMG';
 const oldButton=node({'aria-label':'Увеличить: Old'}),freshButton=node({'aria-label':'Увеличить: New'}),oldArea={querySelectorAll:s=>s==='img'?[oldImage]:s==='button'?[oldButton]:[]};let replaced=null;
 const freshArea={querySelectorAll:s=>s==='img,video'?[freshImage]:s==='img'?[freshImage]:s==='button'?[freshButton]:[],replaceWith:el=>{replaced=el;}};
 retainPreview({key:'IMG:/media/a',area:oldArea},{querySelector:()=>freshArea});assert.equal(replaced,oldArea);assert.equal(oldImage.attrs.alt,'New');assert.equal(oldButton.attrs['aria-label'],'Увеличить: New');assert.equal(oldImage.attrs.src,'/media/a?view=preview');
});

test('revisiting modal controls never resets an already optimized video source',()=>{
 let source='/media/video?view=playback',assignments=0,poster='/media/video?view=thumb';
 const video={getAttribute:k=>k==='src'?source:k==='poster'?poster:null,get src(){return source;},set src(v){source=v;assignments++;},preload:'auto',set poster(v){poster=v;}};
 const root={querySelectorAll:s=>s.endsWith('[controls]')?[video]:[]};
 optimizeMedia(root);optimizeMedia(root);assert.equal(assignments,0);
 source='/media/video?view=stream';optimizeMedia(root);assert.equal(assignments,0);assert.equal(source,'/media/video?view=stream');
});
