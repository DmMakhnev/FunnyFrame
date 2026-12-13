import {batchOverview} from './photo-batch.js';
import {photoPreview,photoRibbon} from './photo-workspace.js';

export function storyMaterials(state,storyId,{technical=false}={}){
  const ids=new Set(state.links.filter(l=>l.story_id===storyId).map(l=>l.asset_id));
  const removed=(state.deleted_assets||[]).filter(a=>a.story_ids?.includes(storyId));
  return [...state.assets,...removed].filter(a=>(ids.has(a.id)||a.deleted)&&!!a.technical_kind===technical).sort((a,b)=>a.created.localeCompare(b.created)||a.id.localeCompare(b.id));
}

export function comparisonSource(assets,display,state={},batch=null){
 if(!display)return null;
 const material=id=>assets.find(a=>a.id===id)||state.assets?.find(a=>a.id===id)||state.deleted_assets?.find(a=>a.id===id);
 if(batch?.items.some(i=>i.source_id===display.id))return display;
 const workflows=state.workflows||[],flow=workflows.find(w=>w.steps?.some(step=>step.output_id===display.id));
 if(flow){let root=flow;const seen=new Set();while(root.parent_id&&!seen.has(root.id)){seen.add(root.id);const parent=workflows.find(w=>w.id===root.parent_id);if(!parent)break;root=parent;}
  if(!batch||batch.items.some(i=>i.workflow_id===root.id||i.source_id===root.source_id))return material(root.source_id)||null;
 }
 if(batch)return null; // Never compare another photograph just because it comes first.
 let source=display;const seen=new Set();while(source?.parent_id&&!seen.has(source.id)){seen.add(source.id);const parent=material(source.parent_id);if(!parent)break;source=parent;}
 return source?.id!==display.id?source:assets[0];
}

export function workMaterialsView({assets,selected,compare=false,batch=null,covers=[],state,E,I}){
  if(!assets.length&&!batch)return '<p class="muted">Материалов пока нет. Добавьте картинку или создайте сцену.</p>';
  const batchKey=batch?'batch:'+batch.id:null,showBatch=!!batch&&(!selected||selected===batchKey||!assets.some(a=>a.id===selected));
  const display=showBatch?null:assets.find(a=>a.id===selected)||assets.at(-1),source=comparisonSource(assets,display,state,batch);
  const preview=showBatch?batchOverview({state,draft:{batch_id:batch.id,batch_scope:'all'},E,I}):photoPreview({source,display,draft:{photo_compare:compare},E,I}).replace('data-action="process-photo-compare"','data-work-compare');
  const leading=batch?`<div class="photo-ribbon-item work-batch-tile"><button data-work-preview="${E(batchKey)}" aria-pressed="${showBatch}" aria-label="Весь пакет" title="Весь пакет"><span class="work-batch-mosaic">${covers.slice(0,4).map(a=>`<img src="${E(a.url+(a.url.includes('?')?'&':'?')+'view=thumb')}" alt="">`).join('')}</span>${batch.items.length>1?`<span class="work-batch-count">${batch.items.length}</span>`:''}</button></div>`:'';
  const ribbon=photoRibbon({source,display,steps:(batch?assets:assets.slice(1)).map(a=>({output_id:a.id,title:a.title})),draft:batch?{batch_item_id:'work-batch:'+batch.id}:{},w:{},state:{assets},E,I,includeSource:!batch,leading}).replaceAll('data-process-preview=','data-work-preview=');
  return '<section class="work-materials" aria-label="Материалы работы">'+preview+ribbon+'</section>';
}
