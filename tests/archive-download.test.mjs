import {test} from 'node:test';
import assert from 'node:assert/strict';
import {receiveArchive,ArchiveDownload,canShareArchive} from '../public/archive-download.js';
const headers={'Content-Type':'application/zip','Content-Length':'6','Content-Disposition':'attachment; filename="FunnyFrame-all-materials.zip"'};
test('archive download reports real received bytes and retains one ready file without re-downloading',async()=>{
 let resolveFetch,calls=0;const progress=[];const d=new ArchiveDownload({fetcher:()=>{calls++;return new Promise(resolve=>{resolveFetch=resolve;});},onChange:s=>progress.push([s.phase,s.received,s.total])});
 const first=d.start('/archive'),again=d.start('/archive');assert.equal(first,again);assert.equal(calls,1);
 resolveFetch(new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([80,75,1]));c.enqueue(new Uint8Array([2,3,4]));c.close();}}),{headers}));
 const file=await first;assert.equal(d.phase,'ready');assert.equal(file.name,'FunnyFrame-all-materials.zip');assert.equal(file.bytes,6);assert.deepEqual([...new Uint8Array(await file.blob.arrayBuffer())],[80,75,1,2,3,4]);assert.ok(progress.some(s=>s[1]===3&&s[2]===6));assert.equal(await d.start('/archive'),file);assert.equal(calls,1);
});
test('cancellation aborts transfer and a late response cannot overwrite a retry',async()=>{
 const pending=[],signals=[];const d=new ArchiveDownload({fetcher:(_url,{signal})=>{signals.push(signal);return new Promise(resolve=>pending.push(resolve));}});
 const old=d.start('/old');d.cancel();assert.equal(signals[0].aborted,true);assert.equal(d.phase,'cancelled');const fresh=d.start('/fresh');pending[0](new Response('oldbad',{headers}));await old;assert.equal(d.phase,'loading');pending[1](new Response('newzip',{headers}));await fresh;assert.equal(d.phase,'ready');assert.equal(await d.file.blob.text(),'newzip');
});
test('failed, incomplete or non-ZIP downloads never become ready files',async()=>{
 await assert.rejects(receiveArchive('/bad',{fetcher:async()=>new Response(JSON.stringify({error:'Войдите снова'}),{status:401,headers:{'Content-Type':'application/json'}})}),/Войдите снова/);
 await assert.rejects(receiveArchive('/short',{fetcher:async()=>new Response('short',{headers})}),/не полностью/);
 await assert.rejects(receiveArchive('/html',{fetcher:async()=>new Response('<html>',{headers:{'Content-Type':'text/html'}})}),/не вернул ZIP/);
});
test('native saving is chosen only when the device can share this exact ZIP file',()=>{
 const file=new File(['zip'],'FunnyFrame-results.zip',{type:'application/zip'});let offered;
 assert.equal(canShareArchive({share(){},canShare:x=>{offered=x.files[0];return true;}},file),true);assert.equal(offered,file);
 assert.equal(canShareArchive({},file),false);assert.equal(canShareArchive({share(){},canShare:()=>false},file),false);assert.equal(canShareArchive({share(){},canShare:()=>{throw Error('unsupported');}},file),false);
});
