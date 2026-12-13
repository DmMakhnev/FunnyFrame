import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isAppleTouchDevice,visibleMediaBounds,initMobileDownloads,initMediaModal} from '../public/mobile-media.js';
import {downloadLink} from '../public/media-actions.js';

test('iPhone and desktop-mode iPad downloads keep the live application tab; desktop behavior is unchanged',()=>{
 const phone={userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'},ipad={userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5};
 assert.ok(isAppleTouchDevice(phone));assert.ok(isAppleTouchDevice(ipad));assert.ok(!isAppleTouchDevice({userAgent:'Windows',platform:'Win32',maxTouchPoints:10}));
 for(const nav of [phone,ipad]){
  let handler;initMobileDownloads({addEventListener:(type,fn,capture)=>{assert.equal(type,'click');assert.equal(capture,true);handler=fn;}},nav);
  const link={getAttribute:()=>null};handler({target:{closest:()=>link}});assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener');
  const managed={getAttribute:()=>null,hasAttribute:k=>k==='data-batch-zip'};handler({target:{closest:()=>managed}});assert.equal(managed.target,undefined);
  const disabled={getAttribute:()=> 'true'};handler({target:{closest:()=>disabled}});assert.equal(disabled.target,undefined);
 }
 let registered=false;initMobileDownloads({addEventListener:()=>{registered=true;}},{userAgent:'Windows'});assert.equal(registered,false);
 const html=downloadLink({url:'/api/templates/test/sample?version=draft',title:'Пример'},String);assert.match(html,/sample\?version=draft&download=1/);assert.doesNotMatch(html,/draft\?download/);
});

test('fullscreen follows the visible mobile viewport, including keyboard offsets, rather than the hidden layout viewport',()=>{
 assert.deepEqual(visibleMediaBounds({width:390,height:540,offsetTop:180,offsetLeft:0},390,844),{left:8,top:188,width:374,height:524});
 assert.deepEqual(visibleMediaBounds(null,1280,720),{left:8,top:8,width:1264,height:704});
 assert.deepEqual(visibleMediaBounds({width:0,height:0,offsetTop:-1},390,844),{left:8,top:8,width:374,height:828});
});

test('fullscreen freezes the underlying page and restores its exact scroll and inline styles after closing or returning to a picker',()=>{
 const previousObserver=globalThis.MutationObserver;let observed;
 globalThis.MutationObserver=class{constructor(fn){observed=fn;}observe(){}};
 try{
  const body={style:{position:'relative',top:'2px',left:'',width:'',overflow:'auto'}},styles={},events={},scrolls=[];
  const modal={open:true,classList:{contains:()=>true},ownerDocument:{body},style:{setProperty:(k,v)=>{styles[k]=v;}},addEventListener:(k,fn)=>{events[k]=fn;}};
  const win={scrollX:0,scrollY:870,innerWidth:390,innerHeight:844,visualViewport:{width:390,height:650,offsetTop:0,offsetLeft:0,addEventListener(){}},addEventListener(){},scrollTo:(...args)=>scrolls.push(args),requestAnimationFrame:fn=>{fn();return 1;}};
  initMediaModal(modal,win);assert.equal(body.style.position,'fixed');assert.equal(body.style.top,'-870px');assert.equal(styles['--media-height'],'634px');
  win.visualViewport.height=720;observed();assert.equal(styles['--media-height'],'704px');assert.equal(body.style.top,'-870px');
  modal.classList.contains=()=>false;observed();assert.deepEqual(body.style,{position:'relative',top:'2px',left:'',width:'',overflow:'auto'});assert.deepEqual(scrolls,[[0,870]]);
  modal.open=false;events.close();assert.equal(scrolls.length,1);
 }finally{globalThis.MutationObserver=previousObserver;}
});
