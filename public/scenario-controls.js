import {composer} from './composer.js';
import {templateURL} from './templates.js';

export function scenarioRequest({draft,E,I,labels,stage=1,working=false,complete=false,action='',button='',disabled=false,placeholder='Расскажите своими словами, что хотите получить',hint='',status='',editable=true,secondary='',extra=''}){
 return `<div class="image-request-frame ${working?'image-working image-attention':''}" aria-busy="${working}">${hint?`<p class="image-request-hint">${E(hint)}</p>`:''}${editable?composer({id:'description',label:'Ваш замысел',value:draft.description,E,I,rows:3,stable:true,placeholder,disabled:working}):''}${extra}<div class="image-request-footer">${action?`<button class="button image-main-action" data-action="${action}" ${disabled||working?'disabled':''}>${E(button)}</button>`:''}</div>${status?`<p class="image-stage-status" role="status">${E(status)}</p>`:''}${secondary?`<div class="scenario-secondary">${secondary}</div>`:''}</div>`;
}
export function scenarioIdeas(items,draft,E,kind){
 const rows=(items||[]).filter(t=>t.type===kind||(kind==='composition'&&t.type==='animation'));
 return `<div class="image-ideas-panel ${rows.length?'':'scenario-no-ideas'}"><div class="image-own-anchor"><button class="image-idea image-own-idea" data-scenario-idea="new" aria-pressed="${!draft.template_id}" aria-label="Своя идея"><b>+</b><span>Своя идея</span></button></div>${rows.length?`<div class="image-ideas" data-carousel-key="scenario-ideas:${kind}" aria-label="Идеи для ${kind==='video'?'видео':'вставки'}">${rows.map(t=>`<button class="image-idea" data-scenario-idea="${E(t.id)}" aria-pressed="${draft.template_id===t.id}" title="${E(t.title)}" aria-label="Идея: ${E(t.title)}"><img src="${templateURL(t.id)}?view=thumb" loading="lazy" decoding="async" alt=""><span>${E(t.title)}</span></button>`).join('')}</div>`:''}</div>`;
}
export function workflowStage(w,{video=false,source=false}={}){
 const labels=video?['Замысел','Описание','Иллюстрация','Видео']:['Замысел','Описание','Результат'];
 if(!w)return {labels,stage:1};
 const steps=(w.steps||[]).filter(s=>s.operation!=='prepare_frame'),current=steps.find(s=>!['completed','cancelled'].includes(s.state));
 let stage=['planning','directing','plan_review','brief_review'].includes(w.state)?2:video?(current?.operation==='video'||!current&&steps.some(s=>s.operation==='video')?4:3):3;
 if(video&&source&&w.state==='ready'&&!current)stage=4;
 return {labels,stage,working:['planning','directing','running','ready'].includes(w.state),complete:w.state==='completed'};
}
export function workflowControls({w,draft,E,I,video=false,source=false}){
 const phase=workflowStage(w,{video,source}),review=w.steps?.find(s=>s.state==='review'),next=review&&w.steps.find(s=>s.position>review.position&&s.state==='waiting');
 let action='',button='',secondary='',status='';
 if(w.state==='plan_review'){status='Описание подготовлено — проверьте перед запуском';action='process-approve-plan';button='Запустить обработку';secondary='<button class="text-button" data-action="process-rework-plan">Изменить описание</button><button class="text-button" data-action="process-cancel">Остановить</button>';}
 if(w.state==='step_review'&&review){action='process-approve-step';button=next?.operation==='video'?'Принять и создать видео':next?'Принять и продолжить':'Принять результат';secondary='<button class="text-button" data-action="process-rework">Переделать</button><button class="text-button" data-action="process-cancel">Остановить</button>';}
 if(phase.working){status=w.state==='planning'?'Готовим описание и план':phase.stage===4?'Создаём видео':phase.stage===3?'Обрабатываем изображение':'Подготавливаем задание';secondary='<button class="text-button" data-action="process-cancel">Остановить</button>';}
 if(w.state==='completed')status='Результат сохранён в библиотеке и «Моих работах»';
 const extra=w.state==='plan_review'?`<div class="scenario-prepared-description">${E(w.normalized_request||w.request||'')}</div>`:'';
 const html=scenarioRequest({draft,E,I,...phase,action,button,secondary,status,editable:false,extra});
 return review?html.replace('data-action="process-approve-step"',`data-action="process-approve-step" data-step-id="${review.id}"`):html;
}
