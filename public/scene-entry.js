export {PHOTO_SCENE_REQUEST} from './process-policy.js';

export function sceneEntries(I,section='all'){
 const html=`<div class="actions"><button class="action-card process-entry" data-action="start-process"><span class="action-icon">${I('plus')}</span><span class="action-arrow">${I('arrow')}</span><h3>Создать сцену</h3><p>Начните с текста или голоса · фото необязательно</p></button><button class="action-card fantasy-entry" data-action="start-fantasy"><span class="action-icon">${I('spark')}</span><h3>Фантазия</h3><p>Неожиданный замысел для вашей картинки</p></button><button class="action-card" data-action="start-photo-process"><span class="action-icon">${I('photo')}</span><h3>Реставрировать и оживить фото</h3><p>Загрузите фотографию · пожелание уже подготовлено</p></button><button class="action-card" data-start="character"><span class="action-icon">${I('plus')}</span><h3>Новый персонаж</h3><p>Создайте героя для следующих сцен</p></button></div>`;
 if(section==='all')return html;
 const cards=html.match(/<button class="action-card[\s\S]*?<\/button>/g)||[];
 return `<div class="actions ${section==='photo'?'photo-actions':'workbench-actions'}">${cards.filter(c=>section==='photo'?c.includes('start-photo-process'):!c.includes('start-photo-process')).join('')}</div>`;
}

export function referenceCard(a,assets,E){
 if(!['character','setting'].includes(a.kind))return '';
 const refs=assets.filter(x=>(x.id===a.id||a.group_id&&x.group_id===a.group_id)&&x.kind===a.kind&&x.mime.startsWith('image/'));
 return `<details class="reference-card"><summary>${a.kind==='character'?'Карточка персонажа':'Карточка обстановки'}</summary><p>${E(a.description?.slice(0,240)||'Описание пока не добавлено.')}</p><div class="reference-thumbs">${refs.map(x=>`<button class="reference-thumb" data-asset="${x.id}" aria-label="Открыть ${E(x.title)}"><img src="${x.url}" alt="${E(x.title)}" loading="lazy"></button>`).join('')}</div><p class="input-hint">Сохранённые изображения. Полный набор ракурсов пока не формируется автоматически.</p></details>`;
}
