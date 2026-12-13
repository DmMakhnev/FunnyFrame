import {rotatePhoto} from './photo-rotation.mjs';
import {id,now,fail} from './store.mjs';
import {PHOTO_ACTIONS,canonicalPhotoActions,photoRequestText,photoOperationIssue,selectedPhotoPreset} from '../public/photo-quick.js';

export class PhotoBatches {
 constructor(store,workflows){
  this.s=store;this.workflows=workflows;
  store.db.exec(`CREATE TABLE IF NOT EXISTS photo_batches(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS photo_batch_items(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES photo_batches(id),source_id TEXT NOT NULL,position INTEGER NOT NULL,actions TEXT NOT NULL DEFAULT '[]',request TEXT NOT NULL DEFAULT '',settings TEXT NOT NULL DEFAULT '{}',workflow_id TEXT,error TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL,updated TEXT NOT NULL,UNIQUE(batch_id,source_id));`);
  if(!store.all('PRAGMA table_info(photo_batch_items)').some(c=>c.name==='preset_id'))store.db.exec('ALTER TABLE photo_batch_items ADD COLUMN preset_id TEXT');
  if(!store.all('PRAGMA table_info(photo_batches)').some(c=>c.name==='started'))store.db.exec('ALTER TABLE photo_batches ADD COLUMN started TEXT');
  store.run("UPDATE photo_batches SET started=updated WHERE started IS NULL AND EXISTS(SELECT 1 FROM photo_batch_items WHERE batch_id=photo_batches.id AND workflow_id IS NOT NULL)");
 }
 own(user,bid){const row=this.s.one('SELECT * FROM photo_batches WHERE id=? AND user_id=?',bid,user.id);if(!row)throw fail('Пакет не найден',404);return row;}
 items(bid){return this.s.all('SELECT * FROM photo_batch_items WHERE batch_id=? ORDER BY position,created,id',bid).map(i=>({...i,actions:JSON.parse(i.actions),settings:JSON.parse(i.settings)}));}
 get(user,bid){return {...this.own(user,bid),items:this.items(bid)};}
 list(user){return this.s.all('SELECT * FROM photo_batches WHERE user_id=? ORDER BY updated DESC LIMIT 100',user.id).map(b=>({...b,items:this.items(b.id)}));}
 create(user,input,idem){
  if(!/^[a-f0-9]{32}$/.test(input.id||''))throw fail('Не указан идентификатор пакета');
  const existing=this.s.one('SELECT * FROM photo_batches WHERE id=?',input.id);if(existing)return this.get(user,input.id);
  const time=now();this.s.run('INSERT INTO photo_batches(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',input.id,user.id,String(input.title||'Пакет фотографий').slice(0,120),time,time);return this.get(user,input.id);
 }
 add(user,bid,input){
  if(this.own(user,bid).started)throw fail('Обработка пакета уже начата. Добавьте фотографии в новый пакет.',409);if(!Array.isArray(input.asset_ids)||!input.asset_ids.length||input.asset_ids.length>200)throw fail('Добавьте фотографии порциями до 200 файлов');
  const ids=[...new Set(input.asset_ids)];for(const aid of ids)this.workflows.source(user.id,aid);
  this.s.transaction(()=>{let pos=this.s.one('SELECT COALESCE(MAX(position),0) n FROM photo_batch_items WHERE batch_id=?',bid).n;for(const aid of ids){const time=now();this.s.run('INSERT OR IGNORE INTO photo_batch_items(id,batch_id,source_id,position,created,updated) VALUES(?,?,?,?,?,?)',id(),bid,aid,++pos,time,time);}this.touch(bid);});return this.get(user,bid);
 }
 async rotate(user,bid,input){
  const check=()=>{const batch=this.own(user,bid),item=this.items(bid).find(i=>i.id===input.item_id);
   if(!item)throw fail('Фотография не найдена в этом пакете',404);
   if(batch.started||item.workflow_id)throw fail('Поворот доступен до запуска обработки. Добавьте фото в новый пакет.',409);
   if(input.revision!==item.revision)throw fail('Фотография изменилась в другой вкладке. Откройте её повторно.',409);return item;
  };
  const item=check(),source=this.workflows.source(user.id,item.source_id);
  return rotatePhoto(this.s,{...source,user_id:user.id},()=>{const current=check();if(current.source_id!==source.id)throw fail('Исходник уже изменился',409);},asset=>{
   this.s.run('UPDATE photo_batch_items SET source_id=?,revision=revision+1,updated=? WHERE id=?',asset.id,now(),item.id);this.touch(bid);
  }).then(()=>this.get(user,bid));
 }
 touch(bid){this.s.run('UPDATE photo_batches SET updated=? WHERE id=?',now(),bid);}
 update(user,bid,input){
  this.own(user,bid);const ids=input.item_ids;if(!Array.isArray(ids)||!ids.length||ids.some(i=>typeof i!=='string'))throw fail('Выберите фотографии');
  const items=this.items(bid).filter(i=>ids.includes(i.id));if(items.length!==new Set(ids).size)throw fail('Фотография не найдена в этом пакете',404);
  if(items.some(i=>i.workflow_id))throw fail('Запущенное задание изменяется в самой работе. Выберите ещё не запущенные фотографии.',409);
  if(input.actions!==undefined&&(!Array.isArray(input.actions)||input.actions.some(a=>!PHOTO_ACTIONS.some(x=>x.id===a))))throw fail('Неизвестная операция');
  if(input.request!==undefined&&(typeof input.request!=='string'||input.request.length>12000))throw fail('Описание слишком длинное');
  if(input.settings!==undefined&&(!input.settings||typeof input.settings!=='object'||Array.isArray(input.settings)))throw fail('Некорректные настройки обработки');
  this.s.transaction(()=>{for(const item of items){if(input.revision!==undefined&&(items.length!==1||input.revision!==item.revision))throw fail('Задание изменилось в другой вкладке. Откройте фотографию ещё раз.',409);
   const preset=input.preset_id===undefined?(input.actions===undefined?item.preset_id:null):input.preset_id;selectedPhotoPreset(input.actions??item.actions,preset);
   const settings=input.settings===undefined?item.settings:{approve_plan:input.settings.approve_plan!==false,approve_steps:input.settings.approve_steps!==false,show_intermediates:true};
   this.s.run('UPDATE photo_batch_items SET preset_id=?,actions=?,request=?,settings=?,error=?,revision=revision+1,updated=? WHERE id=?',preset||null,JSON.stringify(input.actions===undefined?item.actions:canonicalPhotoActions(input.actions)),input.request??item.request,JSON.stringify(settings),'',now(),item.id);
  }this.touch(bid);});return this.get(user,bid);
 }
 launch(user,bid,input){
  this.own(user,bid);if(this.s.setting('paid_enabled')!=='true')throw fail('Платные операции выключены',409);
  const requested=input.item_ids;if(requested!==undefined&&(!Array.isArray(requested)||!requested.length))throw fail('Выберите фотографии');
  const items=this.items(bid).filter(i=>!requested||requested.includes(i.id));if(requested&&items.length!==new Set(requested).size)throw fail('Фотография не найдена',404);
  for(const item of items){
   if(item.workflow_id)continue;
   try{
    if(!item.actions.length&&!item.request.trim())throw fail('Выберите операции или опишите задачу');
    const issue=photoOperationIssue(item.actions,item.request);if(issue)throw fail(issue);
    const custom=!!item.request.trim(),input={entry:'photo',photo_preset:item.preset_id,photo_actions:item.actions,source_id:item.source_id,settings:item.settings,...(custom?{request:photoRequestText(item.actions,item.request)}:{quick_actions:item.actions})};
    const w=this.workflows.create(user,input,'batch-item-'+item.id,{batch_id:bid,batch_item_id:item.id});
    this.s.run('UPDATE photo_batch_items SET workflow_id=?,error=?,revision=revision+1,updated=? WHERE id=?',w.id,'',now(),item.id);this.s.run('UPDATE photo_batches SET started=COALESCE(started,?) WHERE id=?',now(),bid);
    // The explicit packet launch already confirms the fixed preset. Free-form plans keep the user's review setting.
    if(!custom&&w.state==='plan_review')this.workflows.approve(user,w.id,null,w.revision);
   }catch(error){this.s.run('UPDATE photo_batch_items SET error=?,revision=revision+1,updated=? WHERE id=?',String(error.message).slice(0,1000),now(),item.id);}
  }this.touch(bid);return this.get(user,bid);
 }
 approveReady(user,bid,input){
  this.own(user,bid);if(!Array.isArray(input.reviews)||!input.reviews.length||input.reviews.length>200)throw fail('Выберите готовые планы или результаты');
  const items=this.items(bid),results=[],seen=new Set();
  for(const review of input.reviews){try{
   if(!review||seen.has(review.item_id))throw fail('Повторная фотография в списке');seen.add(review.item_id);
   const item=items.find(i=>i.id===review.item_id);if(!item?.workflow_id)throw fail('Фотография не найдена в этом пакете',404);
   const w=this.workflows.own(user.id,review.workflow_id);let ancestor=w,belongs=false,visited=new Set();while(ancestor&&!visited.has(ancestor.id)){visited.add(ancestor.id);if(ancestor.id===item.workflow_id){belongs=true;break;}ancestor=ancestor.parent_id?this.s.one('SELECT * FROM workflows WHERE id=? AND user_id=?',ancestor.parent_id,user.id):null;}if(!belongs)throw fail('Работа не относится к выбранной фотографии',404);
   if(review.kind==='plan'&&w.state==='plan_review')this.workflows.approve(user,w.id,null,review.revision);
   else if(review.kind==='step'&&w.state==='step_review'&&review.step_id)this.workflows.approve(user,w.id,review.step_id,review.revision);
   else throw fail('Состояние изменилось. Обновите список готовых результатов.',409);
   results.push({item_id:item.id,accepted:true});
  }catch(error){results.push({item_id:review?.item_id,accepted:false,error:String(error.message).slice(0,500)});}}
  this.touch(bid);return {...this.get(user,bid),review_results:results};
 }
 stop(user,bid){this.own(user,bid);for(const item of this.items(bid))if(item.workflow_id){const w=this.workflows.own(user.id,item.workflow_id);if(['planning','directing','plan_review','brief_review','step_review','ready','running'].includes(w.state))this.workflows.cancel(user,w.id,w.revision);}this.touch(bid);return this.get(user,bid);}
 remove(user,bid,input){
  this.own(user,bid);const item=this.items(bid).find(i=>i.id===input.item_id);if(!item)throw fail('Фотография не найдена',404);
  this.s.transaction(()=>{
   // Detaching never deletes a file, cancels a provider request, or hides the resulting work.
   for(const w of this.s.all("SELECT id,context FROM workflows WHERE user_id=? AND json_extract(context,'$.batch_id')=? AND json_extract(context,'$.batch_item_id')=?",user.id,bid,item.id)){
    const context=JSON.parse(w.context);context.detached_from_batch=true;this.s.run('UPDATE workflows SET context=?,revision=revision+1,updated=? WHERE id=?',JSON.stringify(context),now(),w.id);
   }
   this.s.run('DELETE FROM photo_batch_items WHERE id=?',item.id);this.touch(bid);
  });return this.get(user,bid);
 }
}
