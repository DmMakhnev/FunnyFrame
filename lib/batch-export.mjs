import {statSync,realpathSync} from 'node:fs';
import {resolve,dirname,extname} from 'node:path';
import {fail} from './store.mjs';
import {batchFinalResults} from '../public/batch-results.js';

const safeName=value=>(value||'Материал').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/g,'').slice(0,90)||'Материал';
export function batchExport(store,batches,user,bid,contents='results'){
 if(!['results','all'].includes(contents))throw fail('Неизвестный состав архива',400);
 const batch=batches.get(user,bid); // Ownership is checked before enumerating work or files.
 const workflows=store.all('SELECT * FROM workflows WHERE user_id=?',user.id).filter(w=>{const c=JSON.parse(w.context||'{}'),registered=store.one('SELECT batch_id FROM photo_batch_items WHERE workflow_id=?',w.id);return (!c.batch_id||c.batch_id===bid)&&(!registered||registered.batch_id===bid);});
 const steps=store.all('SELECT s.* FROM workflow_steps s JOIN workflows w ON w.id=s.workflow_id WHERE w.user_id=? ORDER BY s.position',user.id);
 const grouped=new Map();for(const step of steps){if(!grouped.has(step.workflow_id))grouped.set(step.workflow_id,[]);grouped.get(step.workflow_id).push(step);}
 for(const w of workflows)w.steps=grouped.get(w.id)||[];
 const candidates=contents==='results'?batchFinalResults(batch.items,workflows):batch.items.flatMap((item,index)=>{
  const family=new Set(item.workflow_id?[item.workflow_id]:[]);
  const belongs=w=>{const c=JSON.parse(w.context||'{}'),registered=store.one('SELECT batch_id,id FROM photo_batch_items WHERE workflow_id=?',w.id);return !c.detached_from_batch&&(!c.batch_id||c.batch_id===bid)&&(!c.batch_item_id||c.batch_item_id===item.id)&&(!registered||registered.batch_id===bid&&registered.id===item.id);};let changed=true;
  while(changed){changed=false;for(const w of workflows)if(!family.has(w.id)&&family.has(w.parent_id)&&belongs(w)){family.add(w.id);changed=true;}}
  const source=store.one('SELECT title FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',item.source_id,user.id),folder=String(index+1).padStart(3,'0')+' — '+safeName(source?.title);
  const list=[{asset_id:item.source_id,label:'Исходник'}];
  for(const w of workflows.filter(w=>family.has(w.id)).sort((a,b)=>a.created.localeCompare(b.created))){
   if(w.source_id!==item.source_id)list.push({asset_id:w.source_id,label:'Исходник этапа'});
   for(const m of JSON.parse(w.materials||'[]'))list.push({asset_id:m.id,label:'Референс'});
   for(const step of w.steps){if(step.input_id)list.push({asset_id:step.input_id,label:'Материал этапа'});if(step.output_id)list.push({asset_id:step.output_id,label:step.title});}
   // Story history can be shared with another batch. Only explicit inputs, references and step outputs belong here.
  }
  return list.map((a,n)=>({...a,index:index+1,folder,stage:n}));
 });
 const seen=new Set(),sourceIds=new Set(batch.items.map(i=>i.source_id));
 const root=realpathSync(resolve(store.directory,'media')),entries=[];
 for(const result of candidates){
  if(!result.asset_id||seen.has(result.asset_id)||contents==='all'&&sourceIds.has(result.asset_id)&&result.label!=='Исходник')continue;
  const asset=store.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',result.asset_id,user.id);
  if(!asset||!['image/png','image/jpeg','video/mp4'].includes(asset.mime))continue;
  const file=resolve(root,asset.path);if(dirname(file)!==root)continue;
  try{
   if(dirname(realpathSync(file))!==root)continue;
   const stat=statSync(file);if(!stat.isFile())continue;
   const title=safeName(asset.title);
   const name=contents==='all'?result.folder+'/'+String(result.stage).padStart(3,'0')+' — '+safeName(result.label)+' — '+title+extname(file):String(result.index).padStart(3,'0')+' — '+title+extname(file);
   entries.push({name,path:file,size:stat.size});seen.add(result.asset_id);
  }catch(e){if(e.code!=='ENOENT')throw e;}
 }
 return {entries,info:{files:entries.length,bytes:entries.reduce((sum,e)=>sum+e.size,0)}};
}
