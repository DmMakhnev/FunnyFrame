import {createDecipheriv} from 'node:crypto';

export function importModelSettings(store,bundle,sourceKey){
 if(bundle.version!==1||!Array.isArray(bundle.connections)||!Array.isArray(bundle.assignments)||sourceKey.length!==32)throw new Error('Invalid settings package.');
 const allowed=['id','name','provider','model','base_url','protocol','secret','enabled','revision','capabilities','project','health','catalog','catalog_override','deleted_at'];
 const ids=new Set(bundle.connections.map(c=>c.id));
 store.transaction(()=>{
  if(store.one('SELECT id FROM connections LIMIT 1'))throw new Error('Connection settings already exist; do not overwrite a working server.');
  for(const c of bundle.connections){
   const bytes=Buffer.from(c.secret,'base64'),decipher=createDecipheriv('aes-256-gcm',sourceKey,bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(12,28));
   const secret=store.encrypt(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
   const fields=allowed.filter(key=>Object.hasOwn(c,key));store.run('INSERT INTO connections('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')',...fields.map(key=>key==='secret'?secret:c[key]));
  }
  for(const a of bundle.assignments)store.run('UPDATE assignments SET connection_id=?,estimate=?,parameters=?,system_prompt=?,revision=? WHERE operation=?',ids.has(a.connection_id)?a.connection_id:null,a.estimate,a.parameters,a.system_prompt,a.revision,a.operation);
  for(const r of bundle.compatibility||[])if(/^video-rejected-parameters:[a-f0-9]{32}:/.test(r.key))store.set(r.key,r.value);
  store.set('paid_enabled','false');
 });
 return {connections:bundle.connections.length,assignments:bundle.assignments.length,paid_enabled:false};
}
