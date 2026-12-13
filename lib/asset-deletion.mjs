import {statSync,unlinkSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fail} from './store.mjs';
import {materialStorage} from './material-storage.mjs';

function idsOf(ids){
 if(!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(id=>typeof id!=='string'||!/^(?:[a-f0-9]{32}|seed-[a-z-]+)$/.test(id)))throw fail('Выберите от1 до2000 материалов за один раз');
 return [...new Set(ids)];
}
function inspect(s,workflows,user,id){
 const a=s.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',id,user.id);
 const item={id,title:a?.title||'Недоступный материал',file_size:0,dependencies:[],deletable:false};
 if(!a||a.user_id!==user.id)return {...item,reason:'Этот материал нельзя удалить: он общий, чужой или уже удалён'};
 const root=resolve(s.directory,'media'),target=resolve(root,a.path);
 if(!/^[a-f0-9]{32}\.(png|jpg|jpeg|mp4)$/.test(a.path)||dirname(target)!==root)return {...item,reason:'Неподдерживаемый путь файла'};
 if(s.one('SELECT id FROM character_cards WHERE approved_id=? OR primary_id=? OR EXISTS(SELECT 1 FROM json_each(character_cards.sources) WHERE value=?)',id,id,id)||s.one('SELECT r.id FROM character_renders r JOIN jobs j ON j.id=r.job_id WHERE r.accepted=1 AND j.asset_id=?',id))return {...item,reason:'Материал используется в карточке персонажа. Удалите его из карточки отдельно'};
 if(s.all("SELECT payload FROM jobs WHERE user_id=? AND state IN ('queued','submitting','processing','unknown')",user.id).some(j=>JSON.parse(j.payload).references?.some(r=>r.id===id)))return {...item,reason:'Материал используется в незавершённом задании'};
 if(workflows.guardsAsset(user.id,id))return {...item,reason:'Материал используется в незавершённой обработке'};
 item.dependencies=s.all('SELECT st.id,st.title FROM stories st JOIN story_assets sa ON sa.story_id=st.id WHERE sa.asset_id=? AND st.user_id=?',id,user.id);
 try{item.file_size=statSync(target).size;}catch(e){if(e.code!=='ENOENT')return {...item,reason:'Не удалось проверить файл'};}
 return {...item,deletable:true};
}
export function assetDeletionPlan(s,workflows,user,ids){
 const items=idsOf(ids).map(id=>inspect(s,workflows,user,id));
 return {items,deletable:items.filter(x=>x.deletable).length,bytes:items.filter(x=>x.deletable).reduce((n,x)=>n+x.file_size,0)};
}
export function deleteAssets(s,workflows,user,ids,{trashOnly=false}={}){
 const result={deleted_ids:[],failed:[],freed_bytes:0};
 const statuses=trashOnly?new Map(materialStorage(s,user.id,s.all('SELECT * FROM assets WHERE user_id=?',user.id)).map(a=>[a.id,a.storage_status])):null;
 for(const id of idsOf(ids)){
  if(trashOnly&&statuses.get(id)!=='trash'){result.failed.push({id,title:'Сохранённый материал',reason:'Статус изменён: материал сохранён и исключён из очистки'});continue;}
  // Recheck ownership and live usage immediately before each deletion.
  const item=inspect(s,workflows,user,id);
  if(!item.deletable){result.failed.push({id,title:item.title,reason:item.reason});continue;}
  const a=s.one('SELECT * FROM assets WHERE id=? AND user_id=?',id,user.id);
  try{
   const target=resolve(s.directory,'media',a.path);
   // No recursive removal; remove only the validated file in this application's media folder.
   try{unlinkSync(target);}catch(e){if(e.code!=='ENOENT')throw e;}
   const snapshot={id:a.id,user_id:a.user_id,title:a.title,kind:a.kind,mime:a.mime,created:a.created,ratio:a.ratio,deleted:true,technical_kind:s.one("SELECT id FROM workflow_steps WHERE output_id=? AND operation='prepare_frame'",id)?'animation_frame':undefined,story_ids:item.dependencies.map(x=>x.id)};
   s.transaction(()=>{s.run('INSERT OR REPLACE INTO deleted_materials VALUES(?,?,?,?)',id,user.id,JSON.stringify(snapshot),new Date().toISOString());s.run('DELETE FROM assets WHERE id=? AND user_id=?',id,user.id);});
   result.deleted_ids.push(id);result.freed_bytes+=item.file_size;
  }catch{result.failed.push({id,title:item.title,reason:'Не удалось удалить файл. Материал оставлен в библиотеке'});}
 }
 return result;
}
