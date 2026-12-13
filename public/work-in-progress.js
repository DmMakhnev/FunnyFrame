import {directCreation} from './direct-creation.js';
import {resolvedWorkflow,acceptedAlternative} from './workflow-lineage.js';
const active=new Set(['queued','submitting','processing']);
const openFlows=new Set(['planning','directing','ready','running','brief_review','plan_review','step_review']);
export function characterNextAction(c){
 const p=c.concept||{},b=c.batch||{},renders=c.renders||[];
 if(p.mode==='change'&&!p.applied_id&&renders.some(r=>r.job_id===p.job_id&&r.state==='completed'&&r.asset_id))return {kind:'change',label:'Новый образ готов — примите изменения',token:p.job_id};
 if(p.state==='review')return {kind:'request',label:'Проверьте запрос',token:p.job_id};
 if(['normalizing','launch','generating'].includes(p.state))return {kind:'running',label:'Образ готовится',token:p.job_id+':'+p.state};
 if(['active','waiting'].includes(b.state))return {kind:b.state==='waiting'?'accept':'running',label:b.state==='waiting'?'Примите ракурс для продолжения':'Готовятся ракурсы',token:b.job_id+':'+b.state};
 const views=[...new Set(renders.filter(r=>r.view!=='main'&&r.base_id===c.approved_id).map(r=>r.view))],candidates=views.map(view=>renders.find(r=>r.view===view&&r.base_id===c.approved_id));
 const main=renders.find(r=>r.view==='main'),acceptedMain=renders.find(r=>r.asset_id===c.approved_id);
 if(main&&!main.accepted&&(!c.approved_id||Date.parse(main.created)>Date.parse(acceptedMain?.created||0)))candidates.push(main);
 const pending=candidates.filter(r=>r&&!r.accepted&&r.state==='completed'&&r.asset_id);
 if(pending.length)return {kind:'accept',label:'Есть изображения для принятия',token:pending.map(r=>r.job_id).join(',')};
 if(renders.some(r=>active.has(r.state)))return {kind:'running',label:'Готовятся изображения',token:renders.filter(r=>active.has(r.state)).map(r=>r.job_id+':'+r.state).join(',')};
 if(c.approved_id&&c.reference_count<(c.reference_total||6))return {kind:'prepare',label:'Подготовить остальные ракурсы',token:c.approved_id+':'+c.reference_count};
 return null;
}
export function workItems(state,at=Date.now()){
 const items=[],covered=new Set();
 for(const c of state.characters||[]){for(const r of c.renders||[])covered.add(r.job_id);for(const r of c.records||[])covered.add(r.id);const n=characterNextAction(c);if(n)items.push({id:'character:'+c.id,type:'character',target:c.id,title:c.title,label:n.label,token:n.token,updated:c.updated});}
 for(const w of state.workflows||[]){for(const id of [w.planner_job_id,w.context?.director?.job_id,...(w.steps||[]).map(s=>s.job_id)])if(id)covered.add(id);if(resolvedWorkflow(w,state.workflows||[]).id===w.id&&(openFlows.has(w.state)||['failed','unknown'].includes(w.state)&&at-Date.parse(w.updated)<86400000))items.push({id:'workflow:'+w.id,type:'workflow',target:w.id,title:w.summary||w.request||'Создание сцены',label:acceptedAlternative(w,state.workflows||[])?(w.state==='step_review'?'Новый вариант — ожидает принятия':w.state==='failed'?'Новый вариант — нужен повтор':w.state==='plan_review'?'Новый вариант — проверьте план':'Новый вариант — в работе'):({brief_review:'Примите замысел',plan_review:'Примите план',step_review:'Примите результат',failed:'Нужна проверка',unknown:'Нужна сверка'})[w.state]||'Сцена в работе',token:w.state+':'+w.revision,updated:w.updated});}
 for(const story of state.stories||[]){
  if(story.draft?.creation_abandoned)continue;
  const jobs=(state.jobs||[]).filter(j=>j.story_id===story.id&&!covered.has(j.id));
  const direct=directCreation({...state,jobs},covered.has(story.latest_media_job?.id)?{...story,latest_media_job:null}:story),running=jobs.find(j=>active.has(j.state))||(direct.running?direct.latest:null),result=direct.latest;
  const waiting=direct.awaiting;
  if(running||waiting){const j=running||result;items.push({id:'story:'+story.id,type:'story',target:story.id,title:story.title||'Обработка материала',label:running?'Задание выполняется':'Готово — примите результат',token:j.id+':'+j.state,updated:j.updated});}
 }
 const grouped=new Map();for(const item of items){const flow=item.type==='workflow'?(state.workflows||[]).find(w=>w.id===item.target):null,batch=flow?.context?.batch_id&&!flow.context.detached_from_batch?(state.photo_batches||[]).find(b=>b.id===flow.context.batch_id):null;if(!batch){grouped.set(item.id,item);continue;}const key='batch:'+batch.id;if(!grouped.has(key))grouped.set(key,{...item,id:key,title:batch.title,label:'Пакет — есть незавершённые работы'});}
 items.splice(0,items.length,...grouped.values());
 return items.sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated));
}
export function workList(items,E,{character,workflow,story}={}){
 const entry=x=>'<div class="work-item"><button data-work-type="'+x.type+'" data-work-target="'+x.target+'" class="work-open '+((x.type==='character'&&character===x.target||x.type==='workflow'&&workflow===x.target||x.type==='story'&&story===x.target)?'active':'')+'"><strong>'+E(x.title)+'</strong><small>'+E(x.label)+'</small></button><button data-work-dismiss="'+E(x.id)+'" title="Убрать из списка — работа сохранится" aria-label="Убрать из списка: '+E(x.title)+'">×</button></div>';
 return items.length?'<section class="work-in-progress" aria-label="В работе"><h2>В работе · '+items.length+'</h2>'+items.slice(0,5).map(entry).join('')+(items.length>5?'<details><summary>Ещё · '+(items.length-5)+'</summary>'+items.slice(5).map(entry).join('')+'</details>':'')+'</section>':'';
}
