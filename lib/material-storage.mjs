import {fail} from './store.mjs';

export const STORAGE_STATUSES=['saved','favorite','trash'];
export function materialStorage(s,userId,assets){
 const kept=new Set();
 // Read the complete history, not the limited workflow/job lists returned to the UI.
 for(const r of s.all("SELECT ws.output_id FROM workflows w JOIN workflow_steps ws ON ws.workflow_id=w.id WHERE w.user_id=? AND w.state='completed' AND ws.output_id IS NOT NULL AND ws.operation!='prepare_frame' AND ws.position=(SELECT MAX(x.position) FROM workflow_steps x WHERE x.workflow_id=w.id AND x.output_id IS NOT NULL AND x.operation!='prepare_frame')",userId))kept.add(r.output_id);
 for(const r of s.all("SELECT j.asset_id FROM jobs j WHERE j.user_id=? AND j.state='completed' AND j.asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM workflow_steps ws WHERE ws.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM character_renders cr WHERE cr.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM character_cards c WHERE c.user_id=j.user_id AND c.story_id=j.story_id)",userId))kept.add(r.asset_id);
 for(const c of s.all('SELECT id,approved_id,primary_id FROM character_cards WHERE user_id=?',userId)){
  if(c.approved_id)kept.add(c.approved_id);
  for(const r of s.all('SELECT j.asset_id FROM character_renders r JOIN jobs j ON j.id=r.job_id WHERE r.card_id=? AND r.accepted=1 AND r.base_id=?',c.id,c.approved_id||''))if(r.asset_id)kept.add(r.asset_id);
 }
 const prefix='asset-storage:'+userId+':',overrides=new Map(s.all('SELECT key,value FROM settings WHERE key LIKE ?',prefix+'%').map(r=>[r.key.slice(prefix.length),r.value]));
 return assets.map(a=>({...a,storage_status:overrides.get(a.id)||(a.user_id===null||kept.has(a.id)?'saved':'trash'),storage_explicit:overrides.has(a.id)}));
}
export function setMaterialStorage(s,user,ids,status){
 if(!STORAGE_STATUSES.includes(status)||!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)))throw fail('Выберите материалы и статус хранения');
 const unique=[...new Set(ids)];
 s.transaction(()=>{for(const id of unique){if(!s.owned('assets',id,user.id))throw fail('Материал недоступен',404);s.set('asset-storage:'+user.id+':'+id,status);}});
 return {ok:true};
}
export function storageUsage(assets,userId,limitBytes=null){
 const result={saved_bytes:0,favorite_bytes:0,trash_bytes:0,total_bytes:0,count:0,trash_count:0,limit_bytes:limitBytes,automatic_cleanup:false};
 for(const a of assets)if(a.user_id===userId){const bytes=Math.max(0,Number(a.file_size)||0);result[a.storage_status+'_bytes']+=bytes;result.total_bytes+=bytes;result.count++;if(a.storage_status==='trash')result.trash_count++;}
 return result;
}
