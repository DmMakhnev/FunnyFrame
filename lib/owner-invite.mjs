import {id,hash,now,fail} from './store.mjs';

export function ownerInvite(store,origin){
 const url=new URL(origin);if(url.protocol!=='https:'||url.pathname!=='/'||url.search||url.hash||url.username||url.password)throw fail('Use the HTTPS origin of the application.');
 const token=id()+id(),inviteId=id();
 store.transaction(()=>{
  if(store.one('SELECT id FROM users LIMIT 1'))throw fail('An owner already exists; initialization is closed.',409);
  const previous=store.setting('bootstrap-owner-invite');if(previous)store.run('UPDATE invites SET revoked=1 WHERE id=?',previous);
  store.run('INSERT INTO invites(id,token,expires,budget,used,revoked,created) VALUES(?,?,?,NULL,0,0,?)',inviteId,hash(token),new Date(Date.now()+86400000).toISOString(),now());
  store.set('bootstrap-owner-invite',inviteId);
 });
 url.searchParams.set('invite',token);return url.href;
}
