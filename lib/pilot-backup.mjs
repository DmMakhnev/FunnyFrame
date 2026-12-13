import {DatabaseSync,backup} from 'node:sqlite';
import {mkdirSync,readFileSync,writeFileSync,readdirSync,copyFileSync,lstatSync,existsSync} from 'node:fs';
import {resolve,join,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';

export function activeOperations(directory){
 const db=new DatabaseSync(join(directory,'workshop.sqlite'),{readOnly:true});
 try{return db.prepare("SELECT (SELECT COUNT(*) FROM jobs WHERE state IN ('submitting','processing'))+(SELECT COUNT(*) FROM workflow_steps WHERE operation='prepare_frame' AND state='running') active").get().active;}finally{db.close();}
}
const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
export async function pilotBackup(directory,destination){
 const source=resolve(directory),target=resolve(destination);
 if(target===source||target.startsWith(source+sep)||existsSync(target))throw new Error('Backup destination must be new and outside the data directory.');
 if(!existsSync(join(source,'maintenance.flag')))throw new Error('Enable maintenance mode before backup.');
 if(activeOperations(source))throw new Error('Wait for submitted and processing operations to finish before backup.');
 mkdirSync(target,{recursive:true,mode:0o700});mkdirSync(join(target,'media'),{mode:0o700});
 const db=new DatabaseSync(join(source,'workshop.sqlite'),{readOnly:true});
 try{await backup(db,join(target,'workshop.sqlite'));}finally{db.close();}
 copyFileSync(join(source,'secret.key'),join(target,'secret.key'));
 const files=['workshop.sqlite','secret.key'];
 for(const name of readdirSync(join(source,'media'))){
  if(!/^(?:[a-f0-9]{32}|seed-[a-z-]+)\.(?:png|jpg|jpeg|mp4)$/.test(name)||!lstatSync(join(source,'media',name)).isFile())throw new Error('Unexpected file in media storage; backup stopped.');
  copyFileSync(join(source,'media',name),join(target,'media',name));files.push('media/'+name);
 }
 if(existsSync(join(source,'template-media'))){mkdirSync(join(target,'template-media'),{mode:0o700});for(const name of readdirSync(join(source,'template-media'))){if(!/^[a-f0-9]{32}\.(?:png|jpg|jpeg|webp|mp4)$/.test(name)||!lstatSync(join(source,'template-media',name)).isFile())throw new Error('Unexpected template media file.');copyFileSync(join(source,'template-media',name),join(target,'template-media',name));files.push('template-media/'+name);}}
 const manifest={created:new Date().toISOString(),files:files.map(name=>({name,sha256:digest(join(target,name))}))};
 writeFileSync(join(target,'manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600});return {files:files.length,path:target};
}
export function verifyPilotBackup(directory){
 const root=resolve(directory),manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
 for(const file of manifest.files){const path=resolve(root,file.name),rel=relative(root,path);if(rel.startsWith('..')||!rel||!lstatSync(path).isFile()||digest(path)!==file.sha256)throw new Error('Backup verification failed.');}
 if(!manifest.files.some(f=>f.name==='workshop.sqlite')||!manifest.files.some(f=>f.name==='secret.key'))throw new Error('Incomplete backup.');
 const db=new DatabaseSync(join(root,'workshop.sqlite'),{readOnly:true});try{if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw new Error('Database verification failed.');}finally{db.close();}
 return {ok:true,files:manifest.files.length};
}
export function restorePilotBackup(directory,destination){
 const root=resolve(directory),target=resolve(destination);
 if(existsSync(target)||target===root||target.startsWith(root+sep))throw new Error('Restore only into a new directory outside the backup.');
 verifyPilotBackup(root);const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
 mkdirSync(target,{recursive:true,mode:0o700});mkdirSync(join(target,'media'),{mode:0o700});
 if(manifest.files.some(f=>f.name.startsWith('template-media/')))mkdirSync(join(target,'template-media'),{mode:0o700});
 for(const f of manifest.files){if(!['workshop.sqlite','secret.key'].includes(f.name)&&! /^(?:media|template-media)\/(?:[a-f0-9]{32}|seed-[a-z-]+)\.(?:png|jpg|jpeg|webp|mp4)$/.test(f.name))throw new Error('Unexpected backup entry.');copyFileSync(join(root,f.name),join(target,f.name));}
 return {ok:true,path:target};
}
