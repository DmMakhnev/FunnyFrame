import {recoveryGuide} from './recovery-guide.js';

const names={stt:'Диктовка',normalize:'Подготовка описания',prompt_image:'Подготовка промпта картинки',prompt_video:'Подготовка промпта видео',image:'Создание картинки',image_edit:'Изменение картинки',video:'Создание видео',character:'Персонаж',setting:'Обстановка'};
export function visibleOperationJobs(jobs){return jobs.filter(j=>!['completed','cancelled'].includes(j.state)).slice(0,8);}
export function operationStatusHTML(jobs,{E,I,money}){
 return visibleOperationJobs(jobs).map(j=>{
  const active=['queued','submitting','processing'].includes(j.state);
  const title=j.state==='queued'?'Ожидаем свободного места':j.state==='submitting'?(j.operation==='stt'?'Распознаём диктовку':j.operation==='video'?'Передаём задание видеосервису':['normalize','prompt_image','prompt_video','describe_image'].includes(j.operation)?'Готовим описание и задание':'Создаём изображение'):j.state==='processing'?'Создаём ролик':j.state==='unknown'?'Нужна проверка задания':'Задание не выполнено';
  const message=j.error?recoveryGuide({error:j.error,state:j.state,operation:j.operation}).message:active?'Можно закрыть страницу — работа продолжится.':'Проверьте задание и выберите дальнейшее действие.';
  return `<div class="job ${E(j.state)}" role="status">${active?'<div class="spinner" aria-label="Задание выполняется"></div>':I('history')}<div class="job-copy"><strong>${title}</strong><p>${E(message)}</p>${j.state==='unknown'&&j.external_id?`<button class="text-button" data-check-job="${E(j.id)}">Проверить тот же номер</button>`:''}</div>${active?`<span class="elapsed" data-time="${E(j.created)}"></span>`:''}</div>`;
 }).join('');
}
export function operationRecords(jobs,{E,money}){
 if(!jobs.length)return '';
 const time=value=>{const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(d):'';};
 const states={completed:'Выполнено',cancelled:'Остановлено',queued:'В очереди',submitting:'В работе',processing:'В работе',failed:'Ошибка',unknown:'Нужна сверка'};
 return `<details class="operation-records"><summary>Записи операций · ${jobs.length}</summary><ul>${jobs.map(j=>`<li><span>${E(time(j.created))} · ${E(names[j.operation]||j.operation)} · ${E(states[j.state]||j.state)}</span><small>${j.cost_state==='confirmed'&&j.cost!==null?E(money(j.cost))+' ед.':j.cost_state==='reserved'?'Расход уточняется':'Расход не подтверждён'}</small></li>`).join('')}</ul></details>`;
}
