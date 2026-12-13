import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {navigationItems} from '../public/navigation.js';

test('four one-use invitations give unlimited ordinary access; admin routes remain forbidden',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','pilot-access-')),app=createApp({directory:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const call=async(path,body,cookie)=>{const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,value:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};};
 try{
 const owner=await call('/api/setup',{login:'owner',password:'test-owner-password'});assert.equal(owner.status,200);const admin=owner.cookie;
 const invites=[];for(let i=0;i<4;i++){const r=await call('/api/admin/invites',{budget:null,days:30,access_days:null},admin);assert.equal(r.status,200);invites.push(r.value.token);}assert.equal(new Set(invites).size,4);
 const cookies=[];for(let i=0;i<4;i++){const r=await call('/api/join',{token:invites[i],login:'pilot'+i,password:'test-participant-password',role:'admin',budget:999999,expires:'2099-01-01'});assert.equal(r.status,200);cookies.push(r.cookie);const u=app.store.one('SELECT * FROM users WHERE login=?','pilot'+i);assert.equal(u.role,'user');assert.equal(u.budget,null);assert.equal(u.expires,null);assert.ok(!u.password.includes('test-participant-password'));}
 assert.equal(app.store.one('SELECT COUNT(*) n FROM users').n,5);
 assert.equal((await call('/api/join',{token:invites[0],login:'extra',password:'test-extra-password'})).status,403);
 assert.equal((await call('/api/join',{token:'invalid',login:'outsider',password:'test-extra-password'})).status,403);
 const member=cookies[0];for(const [path,body] of [['/api/admin'],['/api/admin/invites',{}],['/api/admin/settings',{paid_enabled:true}],['/api/admin/user',{id:app.store.one("SELECT id FROM users WHERE role='admin'").id,password:'changed-password'}],['/api/admin/templates/save-template',{}],['/api/admin/assignment',{}]])assert.equal((await call(path,body,member)).status,403,path);
 assert.equal(app.store.setting('paid_enabled'),'false');
 const initial=await call('/api/state',null,member);assert.equal(initial.status,200);assert.equal(initial.value.user.role,'user');assert.equal(initial.value.user.budget,null);assert.equal(initial.value.connections,undefined);
 assert.deepEqual(navigationItems('user').map(n=>n.page),['home','workbench','stories','library','account']);assert.ok(navigationItems('admin').some(n=>n.page==='admin'));
 const legacy=await call('/api/admin/invites',{budget:null,days:7},admin);assert.equal(app.store.one('SELECT access_days FROM invites WHERE token IS NOT NULL AND id=?',legacy.value.id).access_days,30);
 assert.equal((await call('/api/admin/invites',{access_days:-1},admin)).status,400);
 }finally{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','pilot-access-')));rmSync(dir,{recursive:true,force:true});}
});
