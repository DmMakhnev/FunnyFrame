import {operationPlan} from './operation-plan.js';
import {composer} from './composer.js';
import {photoPreview} from './photo-workspace.js';
import {templatePreview} from './template-preview.js';
import {templateURL} from './templates.js';
import {operationRecords} from './operation-status.js';

export const IMAGE_INTRO='Выберите идею ниже и измените её под себя или расскажите простыми словами свою идею — что хотите увидеть.';
export const IMAGE_HINT='Исправьте описание или, ничего не меняя в тексте, надиктуйте свои пожелания. Мы учтём дополнения и подготовим новый запрос.';
const pending=new Set(['queued','submitting','processing']);
export function imageSignature(d){return JSON.stringify([d.description||'',d.custom_prompt||'',d.style||'',d.ratio||'',d.image_size||'']);}
export function imageNeedsExit(d,baseline,userEdited){return !!userEdited&&imageSignature(d)!==baseline;}
export function imageStage({draft,jobs,step,review}){
 const preparation=jobs.find(j=>j.id===draft.creation_description_job),attempt=jobs.find(j=>j.id===draft.creation_job_id);
 if(draft.creation_submitting)return {stage:3,label:'Запускаем генерацию…',working:true};
 if(draft.creation_preparing)return {stage:2,label:'Готовим описание…',working:true};
 if(review)return {stage:3,label:'Результат готов',ready:true};
 if(attempt&&pending.has(attempt.state))return {stage:3,label:'Создаём картинку…',working:true};
 if(attempt?.state==='unknown')return {stage:3,label:'Нужна сверка результата',blocked:true};
 if(preparation&&pending.has(preparation.state))return {stage:2,label:'Готовим описание…',working:true};
 if(step>=2)return {stage:2,label:preparation?.state==='failed'?'Описание можно исправить и запустить':draft.creation_description_edited?'Описание изменено':preparation?.state==='completed'?'Описание обновлено — можно проверить и дополнить':'Описание можно запускать',ready:true};
 return {stage:1,label:'Замысел'};
}
export function imageIdeaAsset(d){if(!d.template_id)return null;return {id:d.template_id+'-sample',title:d.creation_idea_title||d.title||'Образец идеи',url:templateURL(d.template_id),mime:'image/jpeg',...(d.creation_idea_metadata||{})};}
export function imageIdeas(items,d,E){return `<div class="image-ideas-panel"><div class="image-own-anchor" aria-label="Начать свою идею"><button class="image-idea image-own-idea" data-image-idea="new" aria-pressed="${!d.template_id}" aria-label="Своя идея"><span>Своя идея</span></button></div><div class="image-ideas" data-carousel-key="image-ideas" aria-label="Идеи для картинки"><button class="image-idea image-own-card" data-image-idea="new" aria-pressed="${!d.template_id}" aria-label="Своя идея — пустая форма"><strong>Своя идея</strong><small>Готовые идеи →</small></button>${(items||[]).filter(t=>t.type==='image').map(t=>`<button class="image-idea" data-image-idea="${E(t.id)}" aria-pressed="${d.template_id===t.id}" title="${E(t.title)}" aria-label="Идея: ${E(t.title)}"><img src="${templateURL(t.id)}?view=thumb" loading="lazy" decoding="async" alt=""><span>${E(t.title)}</span></button>`).join('')}</div></div>`;}
export function imageCreationView({state,draft,step,storyId,result,source,pending:busy,review,accepted,resultActions,E,I,money,jobsHTML,parametersHtml}){
 const jobs=storyId?state.jobs.filter(j=>j.story_id===storyId):[],stage=imageStage({draft,jobs,step,review}),sample=!result?imageIdeaAsset(draft):null,q=state.quotes?.[draft.editing?'image_edit':'image'];
 const preview=(result||draft.editing&&source)?photoPreview({source:source||result,display:result||source,draft,E,I}):sample?templatePreview(sample,null,E,I).replace('<div class="process-media">','<div class="process-media"><span class="image-idea-caption">Образец идеи · ваш результат может отличаться</span>'):`<div class="photo-preview image-empty-preview"><div class="process-media"><div><span class="image-empty-mark">${I('image')}</span><h2>Создать картинку</h2><p>${IMAGE_INTRO}</p></div></div></div>`;
 const empty=!draft.description?.trim(),disabled=empty||stage.working||stage.blocked||busy||!state.paid_enabled||!q?.ready;
 const action=step<2||draft.creation_description_edited?'review':'generate',button=`<button class="button image-main-action" data-action="${action}" ${disabled?'disabled':''}>${stage.working?stage.label:stage.blocked?'Нужна сверка':step<2||draft.creation_description_edited?'Подготовить описание':draft.editing?'Создать изменённый вариант':'Создать картинку'}</button>`;
 const attention=draft.creation_attention!=='none';
 const request=review?`${resultActions}<details class="image-used-description"><summary>Описание картинки</summary><p>${E(draft.description||'')}</p></details>`:`<div class="image-request-frame ${attention?'image-attention':''} ${stage.working?'image-working':''}" aria-busy="${!!stage.working}">${draft.template_id?`<p class="image-request-hint">${IMAGE_HINT}</p>`:''}${composer({id:'description',label:'Ваш замысел',value:draft.description,E,I,rows:3,stable:true,placeholder:draft.editing?'Расскажите, что нужно изменить на изображении':'Расскажите простыми словами свою идею — что хотите увидеть',disabled:!!stage.working})}${parametersHtml}<div class="image-request-footer">${button}</div><p class="image-stage-status" role="status" aria-live="polite">${step>=2?E(stage.label):''}</p></div>${q?.estimate?`<p class="image-cost">Оценка генерации: ${money(q.estimate)} ед.</p>`:''}${!q?.ready?'<p class="notice warning">Для создания картинки нужно настроить модель в управлении.</p>':''}`;
 return `<div class="photo-back"><button class="text-button" data-nav="home">← На главную</button><button class="text-button photo-works-link" data-nav="stories">Мои работы</button></div><section class="panel creation-workspace image-creation"><h1>${draft.editing?'Изменить картинку':'Создать картинку'}</h1><div class="image-result-frame ${review&&!accepted&&draft.creation_seen_result!==result?.id?'image-attention':''}" data-image-result="${result?.id||''}">${preview}</div>${!review&&!draft.editing?imageIdeas(state.templates,draft,E):''}${request}${operationPlan({state,draft,storyId,source,result:review?result:null,compact:true,E,money})}<details class="creation-details"><summary>Подробности обработки</summary>${operationRecords(jobs,{E,money})}${step>=2?`<label>Задание генерации<textarea id="technical" maxlength="16000" ${stage.working?'disabled':''}>${E(draft.custom_prompt||draft.additional_prompt||draft.description)}</textarea></label>`:''}</details></section>`;
}
