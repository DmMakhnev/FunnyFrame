import {Store,id,hash,now} from '../lib/store.mjs';
const count=Number(process.argv[2]||4),origin=process.env.WORKSHOP_ORIGIN;
if(!process.env.WORKSHOP_DATA||!origin||!Number.isInteger(count)||count<1||count>4)throw new Error('Set WORKSHOP_DATA and WORKSHOP_ORIGIN; count must be 1..4.');
const base=new URL(origin);if(base.protocol!=='https:'||base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw new Error('Use the HTTPS application origin.');
const store=new Store(process.env.WORKSHOP_DATA);
try{
 if(!store.one("SELECT id FROM users WHERE role='admin' AND active=1"))throw new Error('An active owner must already exist.');
 const invitations=store.transaction(()=>Array.from({length:count},()=>{const token=id()+id(),iid=id(),expires=new Date(Date.now()+30*86400000).toISOString();store.run('INSERT INTO invites(id,token,expires,budget,used,revoked,created,access_days) VALUES(?,?,?,NULL,0,0,?,NULL)',iid,hash(token),expires,now());const url=new URL(base);url.searchParams.set('invite',token);return {id:iid,url:url.href,expires,budget:null,access_days:null};}));
 console.log(JSON.stringify({created:now(),invitations},null,2));
}finally{store.close();}
