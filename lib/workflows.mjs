import {generationParameters} from './generation-parameters.mjs';
import {characterForMaterial} from './character-references.mjs';
import {PHOTO_SCENE_REQUEST,processPlanIssue,isPhotoProcess} from '../public/process-policy.js';
import {photoQuickPlan,canonicalPhotoActions,PHOTO_ACTIONS} from '../public/photo-quick.js';
import {resolvedWorkflow} from '../public/workflow-lineage.js';
import {recordWorkflowIncident} from './incidents.mjs';
import {creativeScopeRule,directorInput,controlledPlannerInput} from './creative-input.mjs';
import {CREATIVE_SCENE_CONTRACT,creativeExecutionPacket} from './creative-scene.mjs';
import {CREATIVE_MODE,CREATIVE_LIBRARY,creativeOptions,parseCreativeBrief} from './creative-fantasy.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {id,now,fail} from './store.mjs';
import {policyFor} from './model-policy.mjs';
import {operationById} from './operations.mjs';
import {fitImage} from './video.mjs';
import {imageInfo} from './media.mjs';
import {checkBudget} from './budget.mjs';

const active=['directing','brief_review','planning','ready','running','plan_review','step_review'];
const settingsOf=x=>({show_intermediates:x?.show_intermediates!==false,approve_plan:x?.approve_plan!==false,approve_steps:x?.approve_steps!==false});
const nearest=(ratio,choices)=>{const value=r=>{const [w,h]=r.split(':').map(Number);return w/h;};return [...choices].sort((a,b)=>Math.abs(Math.log(value(ratio)/value(a)))-Math.abs(Math.log(value(ratio)/value(b))))[0];};

export function materialSelectionChanged(before,after){const keys=list=>list.map(m=>[m.id,m.role||'auto']);return JSON.stringify(keys(before))!==JSON.stringify(keys(after));}

export function validateVideoCharacterMaterials(steps,materials){
 const prepared=new Set(),characters=new Set(materials.filter(m=>(m.role==='character'||m.role==='auto'&&m.inferred_role==='character')).map(m=>m.id));
 for(const step of steps){if(['image','image_edit','character'].includes(step.operation)){for(const id of step.material_ids??materials.map(m=>m.id))prepared.add(id);}
 if(step.operation==='video'&&step.material_ids?.some(id=>characters.has(id)&&!prepared.has(id)))throw fail('В плане пропущено добавление персонажа в иллюстрацию. Составьте новый план: сначала изменить изображение с референсом персонажа, затем анимировать готовый кадр. Видео не запущено.',409);}
}

export function parsePlan(text){
  let value;try{value=JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{throw fail('Планировщик вернул нечитаемый план. Платные этапы не запущены.');}
  if(!value||typeof value!=='object')throw fail('Планировщик вернул пустой план');
  if(typeof value.error==='string')throw fail(value.error.slice(0,600));
  if(!Array.isArray(value.steps)||!value.steps.length||value.steps.length>8)throw fail('План должен содержать от 1 до 8 этапов');
  const steps=value.steps.map((s,index)=>{
    if(!['image','character','setting','image_edit','video'].includes(s.operation)||typeof s.instruction!=='string'||!s.instruction.trim()||s.instruction.length>12000||typeof s.title!=='string'||!s.title.trim()||s.title.length>120)throw fail('План содержит неподдерживаемую операцию или некорректное задание');
    if(s.operation==='video'&&index!==value.steps.length-1)throw fail('Анимация должна быть последним этапом');
    const duration=s.operation==='video'&&s.duration!=null&&s.duration!==''?Number(s.duration):undefined;
    if(duration!==undefined&&(!Number.isInteger(duration)||duration<1||duration>300))throw fail('Планировщик указал неверную длительность видео. Укажите целое число секунд или используйте настройку модели.');
    if(s.material_ids!==undefined&&(!Array.isArray(s.material_ids)||s.material_ids.length>5||s.material_ids.some(x=>typeof x!=='string')))throw fail('Некорректные материалы этапа');
    return {operation:s.operation,title:s.title.trim(),instruction:s.instruction.trim(),...(duration!==undefined?{duration}:{}),...(s.material_ids!==undefined?{material_ids:[...new Set(s.material_ids)]}:{})};
  });
  return {summary:String(value.summary||'Обработка изображения').slice(0,600),normalized_request:String(value.normalized_request||'').slice(0,12000),steps,...(value.material_roles?{material_roles:value.material_roles}:{}),...(value.result_kind==='image'||value.result_kind==='video'?{result_kind:value.result_kind}:{})};
}

// The main source is implicit; mentioning it again is not an extra material.
// Unknown IDs and invalid roles remain for the normal validators to reject.
export function normalizePlanSource(plan,sourceId){
  if(!sourceId)return plan;
  return {...plan,steps:plan.steps.map(step=>Array.isArray(step.material_ids)?{...step,material_ids:step.material_ids.filter(id=>id!==sourceId)}:step),...(Array.isArray(plan.material_roles)?{material_roles:plan.material_roles.filter(r=>!(r?.id===sourceId&&['auto','character','setting','style'].includes(r.role)))}:{})};
}

export class Workflows{
  constructor(store,jobs){this.s=store;this.jobs=jobs;this.busy=false;this.stopped=false;this.s.run("UPDATE workflow_steps SET state='waiting',started=NULL WHERE operation='prepare_frame' AND state='running' AND job_id IS NULL");this.resumeTechnicalReviews();}
  resumeTechnicalReviews(){
    for(const row of this.s.all("SELECT w.id,w.review_started,w.updated,st.id AS step_id FROM workflows w JOIN workflow_steps st ON st.workflow_id=w.id WHERE w.state='step_review' AND st.operation='prepare_frame' AND st.state='review' AND st.output_id IS NOT NULL")){
      this.s.transaction(()=>{
        this.s.run("UPDATE workflow_steps SET state='completed' WHERE id=?",row.step_id);
        this.s.run("UPDATE workflows SET state='ready',review_started=NULL,waiting_ms=waiting_ms+?,revision=revision+1,updated=? WHERE id=?",Math.max(0,Date.now()-Date.parse(row.review_started||row.updated)),now(),row.id);
      });
    }
  }
  own(uid,wid){const w=this.s.one('SELECT * FROM workflows WHERE id=? AND user_id=?',wid,uid);if(!w)throw fail('Обработка не найдена',404);return w;}
  source(uid,aid){const a=this.s.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',aid,uid);if(!a||!/^image\/(png|jpeg)$/.test(a.mime))throw fail('Выберите доступную фотографию PNG или JPEG',404);return a;}
  steps(wid){return this.s.all('SELECT * FROM workflow_steps WHERE workflow_id=? ORDER BY position',wid);}
  materials(w){return JSON.parse(w.materials||'[]');}
  readMaterials(uid,value,sourceId=''){
    if(value===undefined)return [];if(!Array.isArray(value)||value.length>5)throw fail('Можно добавить до пяти материалов');
    const found=new Set(),result=[];
    for(const m of value){const aid=typeof m==='string'?m:m?.id;if(typeof aid!=='string')throw fail('Некорректный материал');if(aid===sourceId||found.has(aid))continue;found.add(aid);const a=this.source(uid,aid),role=m?.role||'auto';if(!['auto','character','setting','style'].includes(role))throw fail('Неизвестная роль материала');const card=['auto','character'].includes(role)?characterForMaterial(this.s,uid,aid):null;const title=card?.title||a.title;result.push({id:aid,title,label:'Материал '+(result.length+1)+' — '+title,role,inferred_role:card?'character':['character','setting'].includes(a.kind)?a.kind:null,...(card?{character_id:card.id}: {})});}
    return result;
  }
  labels(materials,source){return Object.fromEntries([...(source?[{id:source.id,label:'Основная картинка',role:'source'}]:[]),...materials.map(m=>({...m,role:m.role==='auto'?m.inferred_role||'auto':m.role}))].map(m=>[m.id,{label:m.label,role:m.role}]));}
  continuation(user,w,input={}){
    const steps=this.steps(w.id),last=steps.filter(s=>['image','character','setting','image_edit'].includes(s.operation)&&s.output_id).at(-1);
    const sourceId=input.source_id||last?.output_id||w.source_id;
    const selected=steps.find(s=>s.output_id===sourceId&&s.operation!=='video');
    if(sourceId!==w.source_id&&!selected)throw fail('Выберите стартовую иллюстрацию из этапов этой сцены',400);
    const source=this.source(user.id,sourceId),position=selected?.position??0;
    return {source,context:{parent_id:w.id,continuation:{selected_source:{id:source.id,position},source_is_current:true,completed_operations:steps.filter(s=>s.position<=position&&['completed','review'].includes(s.state)&&s.output_id).map(s=>({operation:s.operation,output_id:s.output_id}))}}};
  }
  develop(user,wid,input,idem){
    const old=this.own(user.id,wid),previous=this.s.one('SELECT * FROM workflows WHERE user_id=? AND idempotency=?',user.id,idem||'');if(previous)return this.public(previous);
    const previousExperiment=JSON.parse(old.context||'{}').experiment;
    if(previousExperiment&&input.dream?.mode!=='fantasy'&&input.creative?.mode!==CREATIVE_MODE)throw fail('Последовательные эксперименты пока не доступны. Начните от исходной картинки.',409);
    if(old.state!=='completed')throw fail('Сначала примите итоговый результат',409);if(old.revision!==input.revision)throw fail('Обработка обновилась',409);
    if(previousExperiment){
      const origin=previousExperiment.origin_id||old.source_id;
      if(input.source_id&&input.source_id!==origin)throw fail('Новая фантазия начинается от прежнего исходника, а не от результата эксперимента');
      this.source(user.id,origin);
      return this.create(user,{source_id:origin,request:input.request,story_id:old.story_id,materials:input.creative?(input.materials||[]):[],settings:input.settings||JSON.parse(old.settings),dream:input.dream,...(input.creative?{creative:input.creative}:{})},idem,{parent_id:old.id});
    }
    const {source,context}=this.continuation(user,old,input);
    return this.create(user,{source_id:source.id,request:input.request,story_id:old.story_id,materials:input.materials??this.materials(old),settings:input.settings||JSON.parse(old.settings),...(input.dream?{dream:input.dream}:{}),...(input.creative?{creative:input.creative}:{})},idem,context);
  }
  sourceHistory(uid,sourceId){
    const previous=this.s.one("SELECT w.* FROM workflow_steps st JOIN workflows w ON w.id=st.workflow_id WHERE w.user_id=? AND st.output_id=? AND st.state IN ('completed','review') ORDER BY w.created DESC LIMIT 1",uid,sourceId);
    if(!previous)return null;
    const {context}=this.continuation({id:uid},previous,{source_id:sourceId,dream:true});
    context.continuation.inferred_from_material=true;
    return context;
  }
  plannerContext(context){
    if(!context)return null;
    const current={};
    if(context.experiment)current.experiment=context.experiment;
    if(context.continuation)current.continuation={selected_source:{id:context.continuation.selected_source?.id,position:context.continuation.selected_source?.position},source_is_current:true,...(context.continuation.inferred_from_material?{inferred_from_material:true}:{})};
    // Only the unfinished suffix of an explicitly revised active plan is reusable.
    if(context.remaining_plan)current.remaining_plan=context.remaining_plan;
    if(context.video_revision)current.video_revision=context.video_revision;
    if(context.rejected_plan)current.rejected_plan=context.rejected_plan;if(context.material_selection_change)current.material_selection_change=context.material_selection_change;
    return current;
  }
  plannerCatalog(context){
    if(context?.video_revision)return this.catalog().filter(op=>op.operation==='video');
    const exp=context?.experiment;
    return this.catalog().filter(op=>!exp||!exp.animate||exp.animation_mode!=='from_source'||op.operation==='video');
  }
  fantasyIdeas(uid,origin){
    return this.s.all("SELECT id,summary FROM workflows WHERE user_id=? AND source_id=? AND json_extract(context,'$.experiment.mode') IN ('fantasy','dream','controlled_fantasy_v1') AND summary<>'' ORDER BY created DESC LIMIT 8",uid,origin).map(w=>({id:w.id,idea:w.summary.slice(0,400)}));
  }
  recentCreativeIdeas(uid,origin){
    const rows=this.s.all("SELECT id,source_id,summary,context,created FROM workflows WHERE user_id=? AND json_extract(context,'$.director.brief') IS NOT NULL AND json_extract(context,'$.director.reused_from') IS NULL ORDER BY created DESC,id DESC LIMIT 80",uid);
    const same=rows.filter(w=>w.source_id===origin).slice(0,8),other=rows.filter(w=>w.source_id!==origin).slice(0,4);
    return [...same,...other].sort((a,b)=>b.created.localeCompare(a.created)||b.id.localeCompare(a.id)).map(w=>{const b=JSON.parse(w.context).director.brief;return {id:w.id,same_source:w.source_id===origin,title:b.title,transformation:b.transformation.slice(0,700),ending:b.ending.slice(0,400),scope:b.scope,technique_ids:b.technique_ids||[]};});
  }
  catalog(){return ['image','character','setting','image_edit','video'].map(op=>{const q=this.jobs.quote(op);if(!q?.enabled||!q.ready)return null;const c=this.s.one('SELECT * FROM connections WHERE id=?',q.connection_id),p=policyFor(c,JSON.parse(q.parameters),operationById(op));return {operation:op,durations:p.allowed.durations||[],aspect_ratios:p.allowed.aspect_ratios||[]};}).filter(Boolean);}
  stepQuote(step){let spec=step;try{if(typeof step.instruction==='string')spec={...step,...JSON.parse(step.instruction)};}catch{}return this.jobs.quote(step.operation==='image_edit'?({restoration:'image_restore',colorization:'image_color',combined:'image_restore_color'}[spec.processing_profile]||step.operation):step.operation);}
  validateSteps(steps){let estimate=0;for(const step of steps){if(step.operation==='prepare_frame')continue;const q=this.stepQuote(step);if(!q?.enabled||!q.ready)throw fail('Не настроена модель для операции: '+step.title,409);if(step.duration){const c=this.s.one('SELECT * FROM connections WHERE id=?',q.connection_id),p=policyFor(c,JSON.parse(q.parameters),operationById(step.operation));if(!p.allowed.durations.includes(step.duration))throw fail('Длительность '+step.duration+' с недоступна выбранной модели. Разрешено: '+p.allowed.durations.join(', ')+' с. Исправьте план или начните заново.',409);}estimate+=q.estimate;}return estimate;}
  create(user,input,idem,context=null){
    if(!/^[\w-]{16,100}$/.test(idem||''))throw fail('Не указан идентификатор запроса');
    const previous=this.s.one('SELECT * FROM workflows WHERE user_id=? AND idempotency=?',user.id,idem);if(previous)return this.public(previous);
    const generation=generationParameters(this.s,this.jobs,input);if(generation)context={...context,entry:input.entry,generation_parameters:generation};
    let quickPlan=null;
    if(input.quick_actions){
      if(input.entry!=='photo'||input.creative||input.dream||String(input.request||'').trim()||input.materials?.length)throw fail('Дополнительные пожелания и референсы требуют составления плана');
      const durations=this.catalog().find(o=>o.operation==='video')?.durations||[];
      try{quickPlan=photoQuickPlan(input.quick_actions,durations.includes(5)?5:durations.find(d=>d<=10)||durations[0]||5,Object.assign({},...['image_restore','image_color','image_restore_color','video'].map(op=>JSON.parse(this.s.one('SELECT parameters FROM assignments WHERE operation=?',op)?.parameters||'{}').photo_tasks||{})),input.photo_preset);}catch(error){throw fail(error.message);}
      this.validateSteps(quickPlan.steps);
    }
    const photo=input.entry==='photo'||String(input.request||'').trim()===PHOTO_SCENE_REQUEST;
    const source=input.source_id?this.source(user.id,input.source_id):null,materials=this.readMaterials(user.id,input.materials,source?.id),request=String(quickPlan?.summary||input.request||(photo?PHOTO_SCENE_REQUEST:'')).trim()||(input.creative?.mode===CREATIVE_MODE?'Новая фантазия':input.dream?.mode==='fantasy'?'Фантазия':'');
    const issue=processPlanIssue({photo,sourceId:source?.id,request});if(issue)throw fail(issue);
    if(photo&&input.parent_workflow){
      const parent=this.own(user.id,input.parent_workflow);
      const related=this.s.all('SELECT * FROM workflows WHERE user_id=? AND story_id=? ORDER BY created DESC',user.id,parent.story_id),sources=new Set(),seen=new Set();let ancestor=parent;
      while(ancestor&&!seen.has(ancestor.id)&&isPhotoProcess({},ancestor,related)){seen.add(ancestor.id);sources.add(ancestor.source_id);for(const step of this.steps(ancestor.id))if(step.output_id)sources.add(step.output_id);ancestor=related.find(w=>w.id===ancestor.parent_id);}
      if(parent.state!=='completed'||!isPhotoProcess({},parent,related)||!sources.has(source?.id))throw fail('Выберите готовый результат этой обработки');
      context={...context,parent_id:parent.id};input={...input,story_id:parent.story_id};
    }
    if(request.length>12000)throw fail('Расскажите, что хотите создать или изменить');
    if(photo){context={...context,entry:'photo',photo_actions:input.photo_actions||input.quick_actions||[],photo_preset:input.photo_preset||null,...(quickPlan?{quick_actions:input.quick_actions}:{} )};if(!context.batch_id)input={...input,settings:{...input.settings,approve_plan:true}};}
    if(photo&&!quickPlan&&input.photo_actions?.length&&!input.photo_actions.some(a=>['edit','stylize'].includes(a))){
      try{const tasks=Object.assign({},...['image_restore','image_color','image_restore_color','video'].map(op=>JSON.parse(this.s.one('SELECT parameters FROM assignments WHERE operation=?',op)?.parameters||'{}').photo_tasks||{}));context.photo_execution=photoQuickPlan(input.photo_actions,5,tasks,input.photo_preset).steps;}catch(error){throw fail(error.message);}
    }
    if(photo&&input.photo_actions?.some(a=>['edit','stylize'].includes(a))){context.photo_execution=canonicalPhotoActions(input.photo_actions).map(a=>({operation:a==='animate'?'video':'image_edit',processing_profile:a==='color'?'colorization':['restore','enhance'].includes(a)?'restoration':undefined,title:PHOTO_ACTIONS.find(x=>x.id===a).label,instruction:request}));}
    if(source&&!context?.continuation){const history=this.sourceHistory(user.id,source.id);if(history)context={...history,...context,...(input.entry?{entry:input.entry}:{}),continuation:history.continuation};}
    if(input.creative||context?.experiment?.mode===CREATIVE_MODE){
      if(input.dream)throw fail('Выберите один творческий режим');
      if(!source)throw fail('Для новой фантазии выберите исходную картинку');
      const opts=creativeOptions(input.creative||context.experiment,this.catalog().find(o=>o.operation==='video')?.durations||[]);
      if(!context?.director?.brief&&(!this.jobs.quote('direct_fantasy')?.ready||!this.jobs.quote('direct_fantasy')?.enabled))throw fail('Новая фантазия выключена или не настроена администратором',409);
      if(!this.jobs.quote('plan')?.ready||!this.jobs.quote('plan')?.enabled)throw fail('Не настроен планировщик сцены',409);
      const earlier=this.s.all('SELECT context FROM workflows WHERE user_id=? AND id IN (SELECT workflow_id FROM workflow_steps WHERE output_id=?)',user.id,source.id);
      if(earlier.some(w=>JSON.parse(w.context||'{}').experiment))throw fail('Выберите исходник: последовательные эксперименты пока не доступны',409);
      context={...context,experiment:{...opts,origin_id:source.id,...(opts.animate?{animation_mode:'from_source'}:{})},...(context?.director?.brief?{director:{brief:context.director.brief,library_version:context.director.library_version,reused_from:context.parent_id}}:{director:{library_version:CREATIVE_LIBRARY.version}})};
    }
    if(input.dream){
      if(!source)throw fail('Для режима «Как во сне» добавьте исходную картинку');
      const dream=input.dream;
      if(dream.mode!==undefined&&!['dream','fantasy'].includes(dream.mode))throw fail('Неизвестный творческий режим');
      if(!['gentle','vivid','strong'].includes(dream.intensity)||!['auto','impossible_space','living_objects','floating','melting','morphing','disappearing'].includes(dream.theme))throw fail('Неизвестная настройка эксперимента');
      const earlier=this.s.all('SELECT context FROM workflows WHERE user_id=? AND id IN (SELECT workflow_id FROM workflow_steps WHERE output_id=?)',user.id,source.id);
      if(earlier.some(w=>JSON.parse(w.context||'{}').experiment))throw fail('Пока доступен один эксперимент от исходника. Выберите исходную картинку.',409);
      context={...context,experiment:{mode:dream.mode||'dream',intensity:dream.intensity,theme:dream.theme,animate:dream.animate===true,...(dream.animate===true?{animation_mode:'from_source'}:{}),origin_id:source.id}};
    }
    if(this.s.setting('paid_enabled')!=='true')throw fail('Платные операции выключены',409);
    let story=input.story_id?this.s.owned('stories',input.story_id,user.id):null;if(input.story_id&&!story)throw fail('История не найдена',404);
    if(!story){const sid=id();this.s.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',sid,user.id,request.slice(0,65),now(),now());story={id:sid};}
    if(['Новая история','Новая работа'].includes(story.title))this.s.run('UPDATE stories SET title=? WHERE id=?',request.slice(0,65),story.id);
    const wid=id(),time=now();this.s.run('INSERT INTO workflows(id,user_id,story_id,source_id,request,state,settings,parent_id,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?)',wid,user.id,story.id,source?.id||'',request,context?.experiment?.mode===CREATIVE_MODE&&!context.director?.brief?'directing':'planning',JSON.stringify(settingsOf(input.settings)),context?.parent_id||null,time,time,idem);
    this.s.run('UPDATE workflows SET materials=?,context=? WHERE id=?',JSON.stringify(materials),JSON.stringify(context||{}),wid);
    for(const aid of [source?.id,...materials.map(m=>m.id)].filter(Boolean))this.s.run('INSERT OR IGNORE INTO story_assets VALUES(?,?)',story.id,aid);
    if(quickPlan){
      this.insertPlan(wid,quickPlan);
      // Launching a fixed recipe is already the user's execution command.
      // Only free-form, agent-built plans need the separate review path.
      try{this.reserve(this.own(user.id,wid));}catch(error){this.fail(this.own(user.id,wid),error);}
      return this.public(this.own(user.id,wid));
    }
    try{
      if(context?.experiment?.mode===CREATIVE_MODE&&!context.director?.brief)this.startDirector(user,this.own(user.id,wid));
      else if(!context?.batch_id||this.s.one("SELECT COUNT(*) n FROM jobs WHERE user_id=? AND state IN ('queued','submitting','processing')",user.id).n<2)this.startPlanner(user,this.own(user.id,wid));
    }catch(error){this.fail(this.own(user.id,wid),error);}

    return this.public(this.own(user.id,wid));
  }
  jobIds(w){return [...new Set([JSON.parse(w.context||'{}').director?.job_id,w.planner_job_id,...this.steps(w.id).map(s=>s.job_id)].filter(Boolean))];}
  scopeRule(controls){return creativeScopeRule(controls);}
  startDirector(user,w){
    const context=JSON.parse(w.context),source=this.source(user.id,w.source_id),materials=this.materials(w),director=this.jobs.quote('direct_fantasy'),planner=this.jobs.quote('plan');
    if(context.experiment.animate)context.director.contract_version=CREATIVE_SCENE_CONTRACT.version;
    this.s.transaction(()=>{const u=this.s.one('SELECT * FROM users WHERE id=?',user.id),total=this.s.one('SELECT COALESCE(SUM(spent+reserved),0) AS n FROM users').n;checkBudget(this.s,u,total,director.estimate+planner.estimate,true);this.s.run('UPDATE users SET reserved=reserved+? WHERE id=?',planner.estimate,user.id);this.s.run('UPDATE workflows SET reserved=? WHERE id=?',planner.estimate,w.id);});
    const job=this.jobs.create(user,{operation:'direct_fantasy',story_id:w.story_id,description:w.request,references:[source.id,...materials.map(m=>m.id)],reference_labels:this.labels(materials,source),title:'Новая фантазия — художественная постановка',additional_prompt:JSON.stringify(directorInput({request:w.request,experiment:context.experiment,durations:this.catalog().find(o=>o.operation==='video')?.durations||[],materials,previousIdeas:this.recentCreativeIdeas(user.id,source.id)}))},'director-'+w.id);
    context.director.job_id=job.id;this.s.run('UPDATE workflows SET context=? WHERE id=?',JSON.stringify(context),w.id);setImmediate(()=>this.jobs.tick());
  }
  startPlanner(user,w){
    const context=JSON.parse(w.context||'{}'),source=w.source_id?this.source(user.id,w.source_id):null,materials=this.materials(w),controlled=context.experiment?.mode===CREATIVE_MODE;
    const job=this.jobs.create(user,{operation:controlled?'plan':context.experiment?.mode==='fantasy'?'plan_fantasy':context.experiment?'plan_dream':'plan',story_id:w.story_id,description:w.request,references:[source?.id,...materials.map(m=>m.id)].filter(Boolean),reference_labels:this.labels(materials,source),title:'План обработки',additional_prompt:JSON.stringify({... (controlled?controlledPlannerInput({request:w.request,experiment:context.experiment,brief:context.director.brief,materials,catalog:this.plannerCatalog(context),revisionContext:this.plannerContext(context)}):{user_request:w.request,...(context.photo_execution?{expected_photo_steps:context.photo_execution}:{}),...(context.entry==='video'?{requested_result_kind:'video'}:{}),...(context.generation_parameters?{generation_parameters:context.generation_parameters}:{}),has_source:!!source,materials,available_operations:this.plannerCatalog(context),...(context.experiment?{dream:context.experiment}:{}),...(context.experiment?.mode==='fantasy'?{fantasy:context.experiment,previous_ideas:this.fantasyIdeas(user.id,source.id)}:{}),...(Object.keys(context).length?{revision_context:this.plannerContext(context)}:{})}),video_reference_contract:"Техническое правило работы с персонажами: видео получает только готовый стартовый кадр, отдельные референсы персонажей видеомодели не передаются. Если выбранного дополнительного персонажа нужно добавить или изменить по референсу, сначала запланируй image_edit (либо image без исходника) с этим material_id, затем video готовой композиции. Не назначай отдельный референс нового персонажа непосредственно этапу video."})},'plan-'+w.id);
    this.s.run("UPDATE workflows SET planner_job_id=?,state='planning',revision=revision+1,updated=? WHERE id=?",job.id,now(),w.id);setImmediate(()=>this.jobs.tick());
  }
  insertPlan(wid,plan){
    const w=this.s.one('SELECT * FROM workflows WHERE id=?',wid),materials=this.materials(w),allowed=new Set(materials.map(m=>m.id));
    plan=normalizePlanSource(plan,w.source_id);
    for(const step of plan.steps)if(step.material_ids?.some(a=>!allowed.has(a)))throw fail('План ссылается на недоступный материал');
    const context=JSON.parse(w.context||'{}'),experiment=context.experiment;
    if(context.video_revision){
      if(plan.steps.length!==1||plan.steps[0].operation!=='video')throw fail('Для переделки видео нужен один этап анимации от прежнего стартового кадра');
      if(!plan.steps[0].duration)plan.steps[0].duration=context.video_revision.previous_duration;
      plan.normalized_request=plan.steps[0].instruction;
    }
    if(context.entry==='video'&&plan.steps.at(-1)?.operation!=='video')throw fail('Запрошено видео, но план не содержит итогового видео. Генерация изображения отдельно не запущена; подготовьте план повторно.');
    const generation=context.generation_parameters;if(generation){for(const step of plan.steps){if(step.operation==='video'&&generation.duration)step.duration=generation.duration;}}
    if(context.photo_execution){if(plan.steps.length!==context.photo_execution.length||plan.steps.some((step,i)=>step.operation!==context.photo_execution[i].operation))throw fail('План изменил выбранную последовательность отдельных операций. Генерации не запущены; подготовьте план повторно.');plan.steps.forEach((step,i)=>{step.processing_profile=context.photo_execution[i].processing_profile;step.title=context.photo_execution[i].title;});}
    if(context.entry==='photo'&&!context.photo_execution){let assigned=false;for(const step of plan.steps)if(step.operation==='image_edit'&&!step.processing_profile){if(/восстанов|реставрац|улучшение качества|апскейл|upscale/i.test(step.title)||!assigned&&!/цветност|колоризац|раскрас/i.test(step.title)&&(context.photo_actions||[]).some(a=>['restore','enhance'].includes(a))){step.processing_profile='restoration';assigned=true;}else if(!step.processing_profile&&/цветност|колоризац|раскрас/i.test(step.title))step.processing_profile='colorization';}}
    if(experiment?.animate&&experiment.animation_mode==='from_source'&&plan.steps.some(s=>s.operation==='image_edit')){
      const videos=plan.steps.filter(s=>s.operation==='video');
      if(videos.length===1&&plan.steps.every(s=>['image_edit','video'].includes(s.operation))){
        context.plan_adjustment={reason:'from_source',skipped_steps:plan.steps.filter(s=>s.operation==='image_edit').map(s=>({operation:s.operation,title:s.title})),requires_review:true};
        plan.steps=videos;plan.summary='Анимация выбранной готовой иллюстрации: '+videos[0].title;plan.normalized_request=videos[0].instruction;
      }
    }
    if(experiment){
      const expected=experiment.animate?(experiment.animation_mode==='from_source'?['video']:['image_edit','video']):['image_edit'];
      if(JSON.stringify(plan.steps.map(s=>s.operation))!==JSON.stringify(expected))throw fail('План эксперимента не соответствует выбранному режиму: превращение внутри видео должно начинаться с исходного кадра без повторного редактирования. Лишние платные этапы не запущены.');
    }
    if(!w.source_id&&!['image','character','setting'].includes(plan.steps[0]?.operation))throw fail('Без основной картинки первым этапом должно быть создание изображения, персонажа или обстановки');
    if(plan.material_roles!==undefined){if(!Array.isArray(plan.material_roles))throw fail('Некорректные роли материалов');for(const r of plan.material_roles){if(!r||!['character','setting','style','auto'].includes(r.role))throw fail('Планировщик указал неизвестную роль материала');if(w.source_id&&r.id===w.source_id)continue;const m=materials.find(m=>m.id===r.id);if(!m)throw fail('Планировщик назначил роль материалу, которого нет среди выбранных вложений');if(m.role==='auto')m.inferred_role=r.role;}}
    if(experiment?.mode===CREATIVE_MODE&&experiment.animate){const step=plan.steps.find(s=>s.operation==='video'),duration=experiment.duration_request||context.director?.brief?.duration_request;if(duration)step.duration=duration;step.instruction=creativeExecutionPacket(context.director.brief,{duration:step.duration,request:w.request});context.execution_contract=CREATIVE_SCENE_CONTRACT.version;}
    validateVideoCharacterMaterials(plan.steps,materials);
    this.validateSteps(plan.steps);
    this.s.transaction(()=>{for(const [index,step] of plan.steps.entries())this.s.run('INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction) VALUES(?,?,?,?,?,?)',id(),wid,(index+1)*10,step.operation,step.title,JSON.stringify({text:step.instruction,duration:step.duration,processing_profile:step.processing_profile,...(step.material_ids!==undefined?{material_ids:step.material_ids}:{})}));this.s.run('UPDATE workflows SET summary=?,normalized_request=?,revision=revision+1,updated=? WHERE id=?',plan.summary,plan.normalized_request,now(),wid);this.s.run('UPDATE workflows SET materials=?,context=? WHERE id=?',JSON.stringify(materials),JSON.stringify(context),wid);});
  }
  reserve(w){
    const steps=this.steps(w.id).filter(s=>s.state==='waiting').map(s=>({...s,...JSON.parse(s.instruction)})),amount=this.validateSteps(steps);
    this.s.transaction(()=>{const u=this.s.one('SELECT * FROM users WHERE id=?',w.user_id),total=this.s.one('SELECT COALESCE(SUM(spent+reserved),0) AS n FROM users').n;
      if(!u?.active||u.expires&&u.expires<now())throw fail('Доступ закрыт',403);if(this.s.setting('paid_enabled')!=='true')throw fail('Платные операции выключены',409);
      checkBudget(this.s,u,total,amount,true);
      this.s.run('UPDATE users SET reserved=reserved+? WHERE id=?',amount,w.user_id);this.s.run("UPDATE workflows SET reserved=reserved+?,state='ready',error=NULL,waiting_ms=waiting_ms+?,review_started=NULL,revision=revision+1,updated=? WHERE id=?",amount,w.review_started?Math.max(0,Date.now()-Date.parse(w.review_started)):0,now(),w.id);
    });
  }
  release(wid){this.s.transaction(()=>{const w=this.s.one('SELECT user_id,reserved FROM workflows WHERE id=?',wid);if(w?.reserved){this.s.run('UPDATE users SET reserved=reserved-? WHERE id=?',w.reserved,w.user_id);this.s.run('UPDATE workflows SET reserved=0 WHERE id=?',wid);}});}
  fail(w,error,state='failed'){this.release(w.id);this.s.run('UPDATE workflows SET state=?,error=?,finished=?,revision=revision+1,updated=? WHERE id=?',state,String(error.message||error).slice(0,1000),now(),now(),w.id);recordWorkflowIncident(this.s,w.id);}
  approveBrief(user,wid,revision){
    const w=this.own(user.id,wid),context=JSON.parse(w.context||'{}');
    if(w.revision!==revision)throw fail('Замысел обновился. Проверьте его перед принятием.',409);
    if(w.state!=='brief_review'||!context.director?.brief)throw fail('Замысел не ожидает принятия',409);
    this.startPlanner(user,w);
    context.director.accepted_at=now();
    this.s.run('UPDATE workflows SET context=?,waiting_ms=waiting_ms+?,review_started=NULL WHERE id=?',JSON.stringify(context),Math.max(0,Date.now()-Date.parse(w.review_started||w.updated)),w.id);
    return this.public(this.own(user.id,wid));
  }
  redoBrief(user,wid,input,idem){
    const w=this.own(user.id,wid),previous=this.s.one('SELECT * FROM workflows WHERE user_id=? AND idempotency=?',user.id,idem||'');if(previous)return this.public(previous);
    if(w.revision!==input.revision)throw fail('Замысел обновился. Проверьте его перед переделкой.',409);
    if(input.creative?.mode!==CREATIVE_MODE||w.state!=='brief_review'||JSON.parse(w.context||'{}').experiment?.mode!==CREATIVE_MODE)throw fail('Переделка замысла сейчас недоступна',409);
    const child=this.create(user,{source_id:w.source_id,story_id:w.story_id,request:input.request,creative:input.creative,materials:input.materials??this.materials(w),settings:input.settings||JSON.parse(w.settings)},idem,{parent_id:w.id});
    if(child.state!=='failed'){this.release(w.id);this.s.run("UPDATE workflows SET state='superseded',finished=?,waiting_ms=waiting_ms+?,review_started=NULL,revision=revision+1,updated=? WHERE id=?",now(),Math.max(0,Date.now()-Date.parse(w.review_started||w.updated)),now(),w.id);}
    return child;
  }
  approve(user,wid,stepId,revision){const w=this.own(user.id,wid);if(w.revision!==revision)throw fail('Обработка обновилась. Проверьте её состояние перед подтверждением.',409);
    if(!stepId){if(w.state!=='plan_review')throw fail('План не ожидает согласования',409);this.reserve(w);}
    else{const step=this.s.one("SELECT * FROM workflow_steps WHERE id=? AND workflow_id=? AND state='review'",stepId,wid);if(w.state!=='step_review'||!step)throw fail('Этот этап не ожидает согласования',409);
      this.s.transaction(()=>{this.s.run("UPDATE workflow_steps SET state='completed' WHERE id=?",step.id);this.s.run("UPDATE workflows SET state='ready',waiting_ms=waiting_ms+?,review_started=NULL,revision=revision+1,updated=? WHERE id=?",Math.max(0,Date.now()-Date.parse(w.review_started||w.updated)),now(),wid);});}
    setImmediate(()=>this.tick());return this.public(this.own(user.id,wid));
  }
  async tick(){if(this.busy||this.stopped)return;this.busy=true;try{this.collectCancelled();for(const w of this.s.all("SELECT * FROM workflows WHERE state IN ('directing','planning','ready','running') ORDER BY created")){try{await this.advance(w);}catch(error){this.fail(w,error);}}}finally{this.busy=false;}}
  async advance(w){
    w=this.own(w.user_id,w.id);if(!['directing','planning','ready','running'].includes(w.state))return;
    if(w.state==='directing'){
      const context=JSON.parse(w.context),job=this.s.one('SELECT * FROM jobs WHERE id=?',context.director?.job_id);if(!job)return;
      if(['failed','unknown','cancelled'].includes(job.state))return this.fail(w,job.error||'Постановка остановлена',job.state==='unknown'?'unknown':'failed');
      if(job.state!=='completed')return;
      const brief=parseCreativeBrief(JSON.parse(job.payload).result,{requireLivingScene:!!context.director.contract_version,onRepair:info=>{context.director.format_repaired=info;},materials:this.materials(w),durations:this.catalog().find(o=>o.operation==='video')?.durations||[]});
      context.director.brief=brief;this.s.run('UPDATE workflows SET context=?,summary=? WHERE id=?',JSON.stringify(context),brief.title,w.id);
      this.release(w.id);
      this.s.run("UPDATE workflows SET state='brief_review',review_started=?,revision=revision+1,updated=? WHERE id=?",now(),now(),w.id);return;
    }
    if(w.state==='planning'){
      if(!w.planner_job_id&&JSON.parse(w.context||'{}').batch_id){if(this.s.one("SELECT COUNT(*) n FROM jobs WHERE user_id=? AND state IN ('queued','submitting','processing')",w.user_id).n<2)this.startPlanner(this.s.one('SELECT * FROM users WHERE id=?',w.user_id),w);return;}
      const job=this.s.one('SELECT * FROM jobs WHERE id=?',w.planner_job_id);if(!job)return;
      if(['failed','unknown'].includes(job.state))return this.fail(w,job.error,job.state==='unknown'?'unknown':'failed');if(job.state!=='completed')return;
      this.insertPlan(w.id,parsePlan(JSON.parse(job.payload).result));
      if((JSON.parse(w.context||'{}').entry==='photo'&&!JSON.parse(w.context||'{}').batch_id)||settingsOf(JSON.parse(w.settings)).approve_plan||JSON.parse(this.own(w.user_id,w.id).context||'{}').plan_adjustment?.requires_review)this.s.run("UPDATE workflows SET state='plan_review',review_started=?,revision=revision+1,updated=? WHERE id=?",now(),now(),w.id);else this.reserve(this.s.one('SELECT * FROM workflows WHERE id=?',w.id));return;
    }
    let steps=this.steps(w.id),running=steps.find(s=>s.state==='running');
    if(running){const job=this.s.one('SELECT * FROM jobs WHERE id=?',running.job_id);if(!job)return;
      if(['failed','unknown'].includes(job.state)){this.s.run('UPDATE workflow_steps SET state=?,finished=? WHERE id=?',job.state,now(),running.id);return this.fail(w,job.error,job.state);}
      if(job.state!=='completed')return;
      if(!job.asset_id)throw fail('Этап завершён без изображения или ролика');
      const review=settingsOf(JSON.parse(w.settings)).approve_steps;
      this.s.run('UPDATE workflow_steps SET state=?,output_id=?,finished=? WHERE id=?',review?'review':'completed',job.asset_id,now(),running.id);
      this.s.run('UPDATE workflows SET state=?,review_started=?,revision=revision+1,updated=? WHERE id=?',review?'step_review':'ready',review?now():null,now(),w.id);return;
    }
    const next=steps.find(s=>s.state==='waiting');if(!next){this.release(w.id);this.s.run("UPDATE workflows SET state='completed',finished=?,revision=revision+1,updated=? WHERE id=?",now(),now(),w.id);return;}
    // Keep unsent steps durable while the per-user provider queue is full.
    if(next.operation!=='prepare_frame'&&this.s.one("SELECT COUNT(*) n FROM jobs WHERE user_id=? AND state IN ('queued','submitting','processing')",w.user_id).n>=2)return;
    if(!w.story_id)throw fail('История обработки удалена');
    const prior=steps.filter(s=>s.position<next.position&&s.output_id).at(-1),inputId=prior?.output_id||w.source_id,input=inputId?this.source(w.user_id,inputId):null;
    if(!input&&!['image','character','setting'].includes(next.operation))throw fail('Для этого этапа нужна исходная картинка');
    if(next.operation==='prepare_frame'){
      const spec=JSON.parse(next.instruction);this.s.run("UPDATE workflow_steps SET state='running',input_id=?,started=? WHERE id=?",input.id,now(),next.id);
      const bytes=await fitImage(readFileSync(join(this.s.directory,'media',input.path)),this.s.directory,spec.ratio),info=imageInfo(bytes),aid=id(),filename=aid+'.png';writeFileSync(join(this.s.directory,'media',filename),bytes,{flag:'wx'});
      const cancelled=this.own(w.user_id,w.id).state==='cancelled';
      this.s.transaction(()=>{this.s.run('INSERT INTO assets(id,user_id,kind,title,description,group_id,path,mime,ratio,parent_id,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)',aid,w.user_id,'illustration','Кадр для анимации',input.description,aid,filename,info.mime,info.ratio,input.id,now());this.s.run('INSERT INTO story_assets VALUES(?,?)',w.story_id,aid);this.s.run('UPDATE workflow_steps SET state=?,output_id=?,finished=? WHERE id=?','completed',aid,now(),next.id);if(!cancelled)this.s.run('UPDATE workflows SET state=?,review_started=?,revision=revision+1,updated=? WHERE id=?','ready',null,now(),w.id);else this.s.run('UPDATE workflows SET revision=revision+1,updated=? WHERE id=?',now(),w.id);});return;
    }
    if(next.operation==='video')validateVideoCharacterMaterials(steps.map(s=>({...s,...JSON.parse(s.instruction)})),this.materials(w));
    const quote=this.stepQuote(next);if(!quote?.ready||!quote.enabled)throw fail('Модель этапа сейчас недоступна');
    const connection=this.s.one('SELECT * FROM connections WHERE id=?',quote.connection_id),policy=policyFor(connection,JSON.parse(quote.parameters),operationById(next.operation));
    const generation=JSON.parse(w.context||'{}').generation_parameters||{},wanted=generation.ratio||input?.ratio;const ratio=wanted?(policy.allowed.aspect_ratios.includes(wanted)?wanted:nearest(wanted,policy.allowed.aspect_ratios)):policy.defaults.aspect_ratios||policy.allowed.aspect_ratios[0];
    if(next.operation==='video'&&ratio!==input.ratio){this.s.run("INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction) VALUES(?,?,?,'prepare_frame',?,?)",id(),w.id,next.position-1,'Подготовка формата кадра',JSON.stringify({text:'Сохранение картинки целиком с полями, без генерации',ratio}));this.s.run('UPDATE workflows SET revision=revision+1,updated=? WHERE id=?',now(),w.id);return;}
    const spec=JSON.parse(next.instruction),materials=this.materials(w).filter(m=>spec.material_ids===undefined||spec.material_ids.includes(m.id)),references=next.operation==='video'?[input.id]:[input?.id,...materials.map(m=>m.id)].filter(Boolean),release=Math.min(w.reserved,quote.estimate);
    this.s.transaction(()=>{this.s.run('UPDATE workflows SET reserved=reserved-? WHERE id=?',release,w.id);this.s.run('UPDATE users SET reserved=reserved-? WHERE id=?',release,w.user_id);});
    const user=this.s.one('SELECT * FROM users WHERE id=?',w.user_id),job=this.jobs.create(user,{operation:next.operation,processing_profile:spec.processing_profile,story_id:w.story_id,description:next.operation==='video'&&JSON.parse(w.context||'{}').experiment?.mode===CREATIVE_MODE?next.title:spec.text,custom_prompt:spec.text,references:[...new Set(references)],reference_labels:this.labels(materials,input),ratio,duration:spec.duration||policy.defaults.durations,resolution:next.operation==='video'?(generation.resolution||policy.defaults.resolutions):policy.defaults.resolutions,image_size:next.operation==='video'?undefined:(generation.image_size||policy.defaults.image_sizes),style:generation.style,title:next.title},'step-'+next.id);
    this.s.run("UPDATE workflow_steps SET state='running',job_id=?,input_id=?,started=? WHERE id=?",job.id,input?.id||null,now(),next.id);this.s.run("UPDATE workflows SET state='running',revision=revision+1,updated=? WHERE id=?",now(),w.id);setImmediate(()=>this.jobs.tick());
  }
  materialPlanMismatch(w){try{validateVideoCharacterMaterials(this.steps(w.id).map(s=>({...s,...JSON.parse(s.instruction)})),this.materials(w));}catch{return true;}if(w.planner_job_id||!w.parent_id||JSON.parse(w.context||'{}').material_selection_change)return false;const parent=this.s.one('SELECT * FROM workflows WHERE id=? AND user_id=?',w.parent_id,w.user_id);return !!parent&&materialSelectionChanged(this.materials(parent),this.materials(w));}
  retry(user,wid,input,idem){
    if(!/^[\w-]{16,100}$/.test(idem||''))throw fail('Не указан идентификатор повтора');
    const w=this.own(user.id,wid),previous=this.s.one('SELECT * FROM workflows WHERE user_id=? AND idempotency=?',user.id,idem);
    if(previous)return this.public(previous);
    if(this.s.setting('workflow-retry:'+wid)===idem)return this.public(w);
    if(w.revision!==input.revision)throw fail('Обработка обновилась. Проверьте её состояние.',409);
    if(!['failed','cancelled'].includes(w.state))throw fail('Повтор доступен для остановленной обработки',409);
    // A stale tab must not submit another paid retry after a recovery already exists.
    if(input.materials===undefined||!materialSelectionChanged(this.materials(w),this.readMaterials(user.id,input.materials,w.source_id))){
      const related=this.s.all('SELECT * FROM workflows WHERE user_id=? AND story_id=? ORDER BY created DESC',user.id,w.story_id).map(row=>({...row,steps:this.steps(row.id)}));
      const resumed=resolvedWorkflow({...w,steps:this.steps(w.id)},related);
      if(resumed.id!==w.id)return this.public(this.own(user.id,resumed.id));
    }
    if(this.jobIds(w).some(jid=>this.s.one("SELECT id FROM jobs WHERE id=? AND state IN ('queued','submitting','processing','unknown')",jid)))throw fail('Предыдущий запрос ещё выполняется или требует сверки. Новую задачу можно начать отдельно.',409);
    if(this.materialPlanMismatch(w)||input.materials!==undefined&&materialSelectionChanged(this.materials(w),this.readMaterials(user.id,input.materials,w.source_id)))return this.revise(user,wid,{revision:w.revision,materials:input.materials,revision_mode:'regenerate'},idem);
    const next=this.steps(wid).find(s=>s.state!=='completed');
    if(w.state==='failed'&&next?.state==='waiting'&&!next.job_id){
      this.reserve(w);this.s.run('UPDATE workflows SET finished=NULL WHERE id=?',wid);this.s.set('workflow-retry:'+wid,idem);
      setImmediate(()=>this.tick());return this.public(this.own(user.id,wid));
    }
    const child=this.revise(user,wid,{revision:w.revision,step_id:next?.id,revision_mode:'regenerate'},idem);
    if(child.state==='plan_review')return this.approve(user,child.id,null,child.revision);
    return child;
  }
  revise(user,wid,input,idem){
    if(!/^[\w-]{16,100}$/.test(idem||''))throw fail('Не указан идентификатор повтора');
    const w=this.own(user.id,wid);const previous=this.s.one('SELECT * FROM workflows WHERE user_id=? AND idempotency=?',user.id,idem);if(previous)return this.public(previous);if(w.revision!==input.revision)throw fail('Обработка обновилась. Повторите действие после обновления.',409);
    const existing=this.s.one('SELECT * FROM workflows WHERE user_id=? AND idempotency=?',user.id,idem||'');if(existing)return this.public(existing);
    if(w.state==='brief_review')throw fail('Примите замысел или вернитесь к настройкам фантазии',409);
    const steps=this.steps(wid),selected=steps.find(s=>s.id===input.step_id)||(w.state==='plan_review'?steps[0]:steps.find(s=>s.state==='review'&&s.operation!=='prepare_frame')||steps.filter(s=>s.operation!=='prepare_frame'&&s.input_id).at(-1)||steps[0]);
    if(input.step_id&&!steps.some(s=>s.id===input.step_id))throw fail('Этап не найден',404);
    if(w.state==='unknown'){const uncertain=this.jobIds(w).some(j=>this.s.one("SELECT id FROM jobs WHERE id=? AND state='unknown'",j));if(uncertain&&input.acknowledge_uncertain!==true)throw fail('Предыдущий запрос может быть оплачен. Подтвердите отдельную новую попытку; старый запрос останется в журнале для сверки.',409);}
    const revisionMode=input.revision_mode||'regenerate';if(revisionMode==='replan'&&w.state!=='plan_review')throw fail('Переделать план можно до его принятия',409);if(!['regenerate','edit_result','replan'].includes(revisionMode))throw fail('Неизвестный способ переделки');
    const comment=String(input.comment||'').trim().slice(0,12000),suffix=steps.filter(s=>s.position>=(selected?.position||0)&&s.operation!=='prepare_frame');
    if(!steps.length&&['failed','unknown','cancelled'].includes(w.state))return this.create(user,{source_id:w.source_id,story_id:w.story_id,request:comment?w.request+'\n\nУточнение пользователя:\n'+comment:w.request,materials:this.materials(w),settings:JSON.parse(w.settings)},idem,{...JSON.parse(w.context||'{}'),parent_id:w.id});
    const selectedSpec=selected?JSON.parse(selected.instruction):{};
    const sourceId=revisionMode==='edit_result'?selected?.output_id:selectedSpec.regeneration_source_id||selected?.input_id||((['plan_review','failed','cancelled'].includes(w.state))?w.source_id:null);
    if(revisionMode==='edit_result'&&(!['image','character','setting','image_edit'].includes(selected?.operation)||!selected.output_id||!comment))throw fail('Для редактирования выберите готовую картинку и добавьте замечание');
    if((!sourceId&&!['image','character','setting'].includes(selected?.operation))||['directing','planning','running','ready'].includes(w.state))throw fail('Дождитесь завершения этапа',409);
    if(sourceId)this.source(user.id,sourceId);
    const materials=input.materials===undefined?this.materials(w):this.readMaterials(user.id,input.materials,sourceId),materialsChanged=materialSelectionChanged(this.materials(w),materials)||this.materialPlanMismatch(w);
    if(!comment&&selected.state==='failed'){const j=this.s.one('SELECT state FROM jobs WHERE id=?',selected.job_id);if(j?.state==='unknown')throw fail('Сначала сверьте неизвестный запрос',409);}
    const oldContext=JSON.parse(w.context||'{}');
    const context={...(oldContext.entry?{entry:oldContext.entry}:{}),...(oldContext.generation_parameters?{generation_parameters:oldContext.generation_parameters}:{}),...(['failed','cancelled'].includes(w.state)&&selected?.id===steps.find(s=>s.state!=='completed')?.id?{recovery_of:w.id}:{}),...(oldContext.experiment?{experiment:oldContext.experiment}:{}),...(oldContext.director?.brief?{director:{brief:oldContext.director.brief,library_version:oldContext.director.library_version,reused_from:w.id}}:{}),parent_id:w.id,previous_request:w.request,already_done:steps.filter(s=>s.position<selected.position).map(s=>s.title),remaining_plan:suffix.map(s=>({operation:s.operation,title:s.title,...JSON.parse(s.instruction)}))};
    // A changed video task needs a newly prepared, visible description and duration.
    // A repeat without changes still takes the existing no-planner path below.
    if(selected.operation==='video'&&comment&&revisionMode==='regenerate'&&!materialsChanged){
      context.entry='video';context.video_revision={previous_instruction:selectedSpec.text,previous_duration:selectedSpec.duration,requested_changes:comment};
      context.generation_parameters={...oldContext.generation_parameters};delete context.generation_parameters.duration;
      delete context.remaining_plan;delete context.experiment;delete context.director;
      const request=selectedSpec.text+'\n\nИзменения для новой версии видео (заменяют противоречащие им прежние указания):\n'+comment;
      const child=this.create(user,{entry:'video',source_id:sourceId,story_id:w.story_id,request,materials:[],settings:{...JSON.parse(w.settings),approve_plan:true}},idem,context);
      if(child.state!=='failed'&&active.includes(w.state)){this.release(w.id);this.s.run("UPDATE workflows SET state='superseded',finished=?,revision=revision+1,updated=? WHERE id=?",now(),now(),w.id);}
      return child;
    }
    // A changed attachment set invalidates every copied instruction, including downstream video.
    // Rebuild the plan for review; never execute the old four-character text with two references.
    if(materialsChanged){
      context.material_selection_change={selected:materials.map(m=>({id:m.id,title:m.title,role:m.role})),removed:this.materials(w).filter(m=>!materials.some(n=>n.id===m.id)).map(m=>({id:m.id,title:m.title})),selected_materials_are_authoritative:true};
      delete context.remaining_plan;delete context.director;
      const correction='Выбор дополнительных материалов изменён. Актуальны ТОЛЬКО следующие вложения: '+(materials.map(m=>m.title+' ['+m.id+']').join('; ')||'дополнительных материалов нет')+'. Удалённые вложения больше не используются. Пересоставь ВСЕ оставшиеся этапы, включая анимацию, под этот набор. Старые имена и количество добавляемых персонажей из прежнего задания не действуют, если противоречат текущему набору. Уже видимые на исходнике люди и предметы остаются частью исходника. Остальные пожелания сохраняются.';
      const request=w.request+'\n\nАктуальное уточнение пользователя:\n'+correction+(comment?'\n'+comment:'');
      const child=this.create(user,{source_id:sourceId,story_id:w.story_id,request,materials,settings:{...JSON.parse(w.settings),approve_plan:true}},idem,context);
      if(child.state!=='failed'&&active.includes(w.state)){this.release(w.id);this.s.run("UPDATE workflows SET state='superseded',finished=?,revision=revision+1,updated=? WHERE id=?",now(),now(),w.id);}
      return child;
    }
    // Whole-plan changes are explicit and only offered before execution. Stage corrections copy the suffix verbatim.
    if(revisionMode==='replan'||comment&&w.state==='plan_review'&&!!w.planner_job_id&&!input.revision_mode){
      if(revisionMode==='replan'){context.rejected_plan=context.remaining_plan;delete context.remaining_plan;}
      const child=this.create(user,{source_id:sourceId,story_id:w.story_id,request:comment?w.request+'\n\nУточнение пользователя:\n'+comment:w.request,materials,settings:{...JSON.parse(w.settings),approve_plan:true}},idem,context);
      if(child.state!=='failed'&&active.includes(w.state)){this.release(w.id);this.s.run("UPDATE workflows SET state='superseded',finished=?,revision=revision+1,updated=? WHERE id=?",now(),now(),w.id);}
      return child;
    }
    const copies=suffix.map(step=>({...step,spec:JSON.parse(step.instruction)}));
    const first=copies[0];if(revisionMode==='edit_result'&&first)first.operation='image_edit';if(!first)throw fail('Нет этапа для переделки');
    {
      const base=first.spec.base_text||first.spec.text,comments=[...(first.spec.comments||[]),...(comment?[comment]:[])];
      first.spec={...first.spec,base_text:base,comments,regeneration_source_id:first.spec.regeneration_source_id||selected.input_id||w.source_id,revision_mode:revisionMode,text:revisionMode==='edit_result'?JSON.stringify({mode:'edit_result',original_task:base,previous_clarifications:first.spec.comments||[],requested_changes:comment}):base+(comments.length?'\n\nУточнения пользователя (учесть при новом выполнении этапа):\n'+comments.join('\n'):'')};
      if(first.spec.text.length>12000)throw fail('Уточнения слишком длинные: сократите текст перед повтором');
    }
    if(input.materials!==undefined)first.spec.material_ids=materials.map(m=>m.id);
    this.validateSteps(copies.map(s=>({...s,...s.spec})));
    if(this.s.setting('paid_enabled')!=='true')throw fail('Платные операции выключены',409);
    const nw=id(),time=now(),summary=(revisionMode==='edit_result'?'Редактирование результата: ':'Переделка этапа: ')+selected.title;
    this.s.transaction(()=>{
      this.s.run('INSERT INTO workflows(id,user_id,story_id,source_id,request,normalized_request,summary,state,settings,parent_id,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',nw,user.id,w.story_id,sourceId||'',w.request,comment?(w.normalized_request||w.request)+'\n\nУточнение: '+comment:w.normalized_request,summary,'plan_review',w.settings,w.id,time,time,idem);
      this.s.run('UPDATE workflows SET materials=?,context=? WHERE id=?',JSON.stringify(materials),JSON.stringify(context),nw);
      for(const aid of [sourceId,...materials.map(m=>m.id)].filter(Boolean))this.s.run('INSERT OR IGNORE INTO story_assets VALUES(?,?)',w.story_id,aid);
      for(const [index,step] of copies.entries())this.s.run('INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction) VALUES(?,?,?,?,?,?)',id(),nw,(index+1)*10,step.operation,step.title,JSON.stringify(step.spec));
      if(active.includes(w.state)){
        this.s.run('UPDATE users SET reserved=reserved-? WHERE id=?',w.reserved,w.user_id);
        this.s.run("UPDATE workflows SET reserved=0,state='superseded',finished=?,revision=revision+1,updated=? WHERE id=?",time,time,w.id);
      }
    });
    const created=this.own(user.id,nw);if(!settingsOf(JSON.parse(w.settings)).approve_plan){try{this.reserve(created);}catch(error){this.s.run('UPDATE workflows SET error=? WHERE id=?',error.message,nw);}}
    return this.public(this.own(user.id,nw));
  }

  public(w){
    const steps=this.steps(w.id),ids=this.jobIds(w),jobs=ids.map(j=>this.s.one('SELECT id,state,cost,cost_state,estimate,created,updated,connection,payload FROM jobs WHERE id=?',j)).filter(Boolean);
    const confirmed=jobs.filter(j=>j.cost_state==='confirmed').reduce((n,j)=>n+j.cost,0),reserved=jobs.filter(j=>j.cost_state==='reserved').reduce((n,j)=>n+j.estimate,0)+w.reserved;
    const elapsed=j=>Math.max(0,(j.state==='queued'||j.state==='processing'||j.state==='submitting'?Date.now():Date.parse(j.updated))-Date.parse(j.created));
    return {...w,materials:this.materials(w),context:JSON.parse(w.context||'{}'),settings:settingsOf(JSON.parse(w.settings)),idempotency:undefined,review_started:undefined,steps:steps.map(s=>{const j=jobs.find(j=>j.id===s.job_id),p=JSON.parse(s.instruction);return {...s,instruction:p.text,duration:p.duration,comments:p.comments||[],model_name:j?JSON.parse(j.connection).name:null,model_id:j?JSON.parse(j.connection).model:null,execution_operation:s.operation==='image_edit'?({restoration:'image_restore',colorization:'image_color',combined:'image_restore_color'}[p.processing_profile]||s.operation):s.operation,image_size:j?JSON.parse(j.payload).image_size:undefined,resolution:j?JSON.parse(j.payload).resolution:undefined,elapsed_ms:j?elapsed(j):s.started?Math.max(0,Date.parse(s.finished||now())-Date.parse(s.started)):0,cost:j?.cost??(s.operation==='prepare_frame'&&s.finished?0:null),estimate:j?.estimate||(s.operation==='prepare_frame'?0:this.stepQuote(s)?.estimate||0),cost_state:j?.cost_state||(s.operation==='prepare_frame'?'confirmed':null)};}),stats:{confirmed,reserved,has_unconfirmed:jobs.some(j=>j.cost_state!=='confirmed'),processing_ms:jobs.reduce((n,j)=>n+elapsed(j),0)+steps.filter(s=>s.operation==='prepare_frame'&&s.finished).reduce((n,s)=>n+Date.parse(s.finished)-Date.parse(s.started),0),waiting_ms:w.waiting_ms+(w.review_started?Math.max(0,Date.now()-Date.parse(w.review_started)):0)},planner_result:jobs.find(j=>j.id===w.planner_job_id)?JSON.parse(jobs.find(j=>j.id===w.planner_job_id).payload).result:undefined};
  }
  list(uid){return this.s.all('SELECT * FROM workflows WHERE user_id=? ORDER BY created DESC LIMIT 100',uid).map(w=>this.public(w));}
  collectCancelled(){
    for(const st of this.s.all("SELECT st.*,j.state AS job_state,j.asset_id FROM workflow_steps st JOIN workflows w ON w.id=st.workflow_id JOIN jobs j ON j.id=st.job_id WHERE w.state='cancelled' AND st.state='running' AND j.state IN ('completed','failed','unknown','cancelled')")){
      this.s.run('UPDATE workflow_steps SET state=?,output_id=?,finished=? WHERE id=?',st.job_state,st.asset_id||null,now(),st.id);
      this.s.run('UPDATE workflows SET revision=revision+1,updated=? WHERE id=?',now(),st.workflow_id);
    }
  }
  cancel(user,wid,revision){
    const w=this.own(user.id,wid);if(w.state==='cancelled')return this.public(w);
    if(['completed','superseded'].includes(w.state))return this.public(w);
    // Stopping is safe even if a polling revision has just changed: it only prevents further work.
    this.release(wid);
    for(const j of this.jobIds(w).map(jid=>this.s.one("SELECT * FROM jobs WHERE id=? AND state='queued'",jid)).filter(Boolean)){
      this.jobs.settle(j,0);this.s.run("UPDATE jobs SET state='cancelled',error='Остановлено до отправки провайдеру',updated=? WHERE id=?",now(),j.id);
    }
    this.s.run("UPDATE workflow_steps SET state='cancelled',finished=? WHERE workflow_id=? AND state IN ('waiting','review')",now(),wid);
    this.s.run("UPDATE workflows SET state='cancelled',finished=?,review_started=NULL,revision=revision+1,updated=? WHERE id=?",now(),now(),wid);
    this.collectCancelled();return this.public(this.own(user.id,wid));
  }

  guardsAsset(uid,aid){return this.s.one("SELECT w.id FROM workflows w WHERE w.user_id=? AND w.state IN ('directing','brief_review','planning','ready','running','plan_review','step_review','unknown') AND (w.source_id=? OR EXISTS(SELECT 1 FROM json_each(w.materials) m WHERE json_extract(m.value,'$.id')=?) OR EXISTS(SELECT 1 FROM workflow_steps st WHERE st.workflow_id=w.id AND (st.input_id=? OR st.output_id=? OR json_extract(st.instruction,'$.regeneration_source_id')=?)))",uid,aid,aid,aid,aid,aid);}
}
