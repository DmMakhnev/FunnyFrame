import {directCreation} from './direct-creation.js';
import {resolvedWorkflow} from './workflow-lineage.js';
const labels={plan_review:'Проверьте план',step_review:'Проверьте результат',failed:'Продолжить',unknown:'Нужна сверка',planning:'План',running:'Обработка',ready:'В очереди',directing:'Замысел',brief_review:'Примите замысел'};
const pending=new Set(['queued','submitting','processing','unknown']);
const by=(rows,key)=>{const out=new Map();for(const row of rows){const k=row[key];if(!out.has(k))out.set(k,[]);out.get(k).push(row);}return out;};
export function workItems(state,stories=state.stories){
 const flows=state.workflows||[],assets=state.assets||[],jobs=state.jobs||[],batches=(state.photo_batches||[]).filter(b=>b.items.length);
 const assetMap=new Map(assets.map(a=>[a.id,a])),flowMap=new Map(flows.map(w=>[w.id,w])),flowStories=by(flows,'story_id'),jobStories=by(jobs,'story_id'),links=by(state.links||[],'story_id'),characters=new Map((state.characters||[]).map(c=>[c.story_id,c]));
 const batchIds=new Set(batches.map(b=>b.id)),members=new Set(flows.filter(w=>batchIds.has(w.context?.batch_id)&&!w.context?.detached_from_batch).map(w=>w.story_id));
 const resolved=new Map(),resolve=w=>{if(!w)return null;if(!resolved.has(w.id))resolved.set(w.id,resolvedWorkflow(w,flows));return resolved.get(w.id);};
 const latest=ws=>ws.map(resolve).filter(Boolean).sort((a,b)=>(b.updated||'').localeCompare(a.updated||''))[0];
 const outputs=w=>(w?.steps||[]).filter(s=>s.operation!=='prepare_frame'&&s.output_id).map(s=>assetMap.get(s.output_id)).filter(Boolean);
 const chronological=rows=>[...new Map(rows.filter(Boolean).map(a=>[a.id,a])).values()].filter(a=>!a.technical_kind).sort((a,b)=>(a.created||'').localeCompare(b.created||''));
 const list=stories.filter(s=>!members.has(s.id)&&(!s.draft?.creation_abandoned||s.result_id||jobs.some(j=>j.story_id===s.id&&['image','image_edit','video'].includes(j.operation)))).map(story=>{
  const w=latest(flowStories.get(story.id)||[]),sj=jobStories.get(story.id)||[],result=outputs(w).at(-1)||assetMap.get(story.result_id||sj.find(j=>j.asset_id)?.asset_id);
  const materials=chronological([...(links.get(story.id)||[]).map(l=>assetMap.get(l.asset_id)),...sj.map(j=>assetMap.get(j.asset_id)),assetMap.get(w?.source_id),...outputs(w),result]);
  const direct=directCreation(state,story),job=sj.find(j=>pending.has(j.state))||(direct.latest&&pending.has(direct.latest.state)?direct.latest:null),awaiting=!w&&direct.awaiting,status=labels[w?.state]||(job?(job.state==='unknown'?'Нужна сверка':'Обработка'):awaiting?'Примите результат':''),c=characters.get(story.id),main=assetMap.get(c?.approved_id||c?.primary_id);
  const cover=main||result||assetMap.get(w?.source_id)||materials.at(-1),hasResult=!!(main||result);
  return {id:'story:'+story.id,story,workflow:w,cover,title:c?.title||result?.title||story.title,status,draft:!hasResult&&!status,active:!!status,time:status?(w?.updated||job?.created||story.updated):(main?.created||result?.created||w?.finished||story.created||story.updated),materials};
 });
 for(const b of batches){
  const ws=b.items.map(i=>resolve(flowMap.get(i.workflow_id))),done=ws.filter(w=>w?.state==='completed').length;
  const status=ws.map(w=>labels[w?.state]).find(Boolean)||(b.items.some(i=>i.error)?'Нужно исправить':done===b.items.length?'':b.started?'В работе':'Черновик');
  const covers=b.items.map((i,n)=>outputs(ws[n]).at(-1)||assetMap.get(i.source_id)).filter(Boolean),materials=chronological(b.items.flatMap((i,n)=>[assetMap.get(i.source_id),...outputs(ws[n])]));
  list.push({id:'batch:'+b.id,batch:b,title:b.title,covers:covers.slice(0,4),cover:covers[0],count:b.items.length,status,draft:!b.started,active:!!status&&status!=='Черновик',time:done===b.items.length?covers.reduce((t,a)=>a.created>t?a.created:t,b.created):(b.updated||b.created),materials});
 }
 return list.sort((a,b)=>Number(b.active)-Number(a.active)||Number(a.draft)-Number(b.draft)||(b.time||'').localeCompare(a.time||'')||a.id.localeCompare(b.id));
}
