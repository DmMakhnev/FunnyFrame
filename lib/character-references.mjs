import {fail} from './store.mjs';
// Expand only a scene's selected character; preparation of new views must stay independent.
export function characterForMaterial(store,userId,assetId){
 return store.one('SELECT id,title FROM character_cards WHERE user_id=? AND (approved_id=? OR (approved_id IS NULL AND primary_id=?))',userId,assetId,assetId);
}
export function characterReferenceLabels(store,userId,references,labels={}){
 const result={...labels};
 for(const id of references){
  if(labels[id]?.role!=='character')continue;
  const c=characterForMaterial(store,userId,id);
  if(c)result[id]={...labels[id],title:c.title,label:(labels[id].label?.match(/^Материал \d+/)?.[0]||'Персонаж')+' — '+c.title,character_id:c.id,character_view:'main'};
 }
 return result;
}
export function sceneCharacterReferences(store,userId,references,labels={},limit=Infinity,{bodyOnly=false}={}){
 const essential=[...new Set(references)],expandedLabels=characterReferenceLabels(store,userId,essential,labels),groups=[];
 if(essential.length>limit)throw fail('Лимит модели не вмещает исходную сцену и основные изображения всех выбранных материалов. Выберите модель с большим лимитом референсов.');
 for(const id of essential){
  if(labels[id]?.role!=='character')continue;
  const card=store.one('SELECT id,approved_id,title FROM character_cards WHERE user_id=? AND approved_id=?',userId,id);
  if(!card)continue;
  const views=store.all("SELECT r.view,j.asset_id FROM character_renders r JOIN jobs j ON j.id=r.job_id JOIN assets a ON a.id=j.asset_id WHERE r.card_id=? AND r.base_id=? AND r.accepted=1 AND j.state='completed' AND a.user_id=? ORDER BY r.created,r.rowid",card.id,card.approved_id,userId);
  const body=['full_body','full_body_front','full_body_side'].map(v=>views.find(r=>r.view===v)).find(Boolean);
  const ordered=(bodyOnly?[body]:[body,...['three_quarter','profile','full_body','full_body_front','full_body_side'].map(v=>views.find(r=>r.view===v))]).filter(Boolean);
  const queue=[...new Map(ordered.map(r=>[r.asset_id,r])).values()].filter(r=>!essential.includes(r.asset_id));
  for(const r of queue)expandedLabels[r.asset_id]={role:'character',title:card.title,label:card.title+' — '+r.view+' (тот же персонаж)',character_id:card.id,character_view:r.view};
  groups.push({character_id:card.id,title:card.title,main_id:id,queue});
 }
 const all=[...new Set([...essential,...groups.flatMap(g=>g.queue.map(r=>r.asset_id))])],result=[...essential];
 // Round-robin: every character gets its main first, then one body, then other angles.
 for(let index=0;result.length<limit;index++){
  let found=false;
  for(const g of groups){const r=g.queue[index];if(!r)continue;found=true;if(result.length<limit&&!result.includes(r.asset_id))result.push(r.asset_id);}
  if(!found)break;
 }
 const selection={available:all.length,used:result.length,limit:Number.isFinite(limit)?limit:null,reduced:result.length<all.length,characters:groups.map(g=>({character_id:g.character_id,title:g.title,available:1+g.queue.length,used:result.filter(id=>id===g.main_id||g.queue.some(r=>r.asset_id===id)).length}))};
 return {references:result,labels:expandedLabels,selection};
}

// Display names follow the card; historical paid request snapshots stay unchanged.
export function characterDisplayAssets(store,userId,assets){
 const rows=store.all('SELECT c.id card_id,c.title,c.approved_id,r.view,j.asset_id FROM character_cards c JOIN character_renders r ON r.card_id=c.id JOIN jobs j ON j.id=r.job_id WHERE c.user_id=? AND j.asset_id IS NOT NULL',userId),names=new Map(rows.map(r=>[r.asset_id,r]));
 return assets.map(a=>{const r=names.get(a.id);return r?{...a,title:r.asset_id===r.approved_id?r.title:r.title+' · '+({main:'Основной образ',three_quarter:'Три четверти',profile:'Профиль',full_body:'Фигура целиком',full_body_front:'Фигура спереди',full_body_side:'Фигура сбоку'}[r.view]||r.view),character_card_id:r.card_id}:a;});
}
