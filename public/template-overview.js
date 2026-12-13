import {templateAsset} from './template-workspace.js';
import {templatePreview} from './template-preview.js';
import {templateDetail,TEMPLATE_LABELS} from './templates.js';
export function templateOverview(t,assets,E,I,{preview=false}={}){
 const live=!preview&&t.live;
 const a=templateAsset(t,'sample',assets),before=t.type==='operations'?templateAsset(t,'before',assets):null;
 const content=live?templateDetail(live,E,false,I).replace('<textarea id="template-request"','<textarea readonly id="template-request"').replace('Описание · можно изменить','Описание'):templatePreview(a,before,E,I)+`<p class="quiet">${[t.ratio,t.image_size||t.resolution,t.style,t.duration&&['video','animation'].includes(t.type)?t.duration+' с':null].filter(Boolean).map(E).join(' · ')}</p>${t.type==='operations'?`<p>${(t.actions||[]).map(x=>({restore:'Восстановить',color:'Цветность',enhance:'Улучшить качество',animate:'Оживить'})[x]||x).map(E).join(' → ')}</p>`:`<label>Описание<textarea readonly rows="3">${E(t.prompt||'')}</textarea></label>`}`;
 if(preview)return content;
 return `<section class="panel full creation-workspace template-overview"><div class="photo-back"><button class="text-button" data-action="template-editor-back">← Шаблоны</button><span class="input-hint">${live?'Шаблон':'Черновик'}</span></div><h2>${E(live?.title||t.title||TEMPLATE_LABELS[t.type])}</h2>${content}<div class="row"><button class="button" data-action="template-begin-edit">${t.has_draft?'Изменить · есть черновик':'Изменить'}</button><button class="text-button" data-action="template-delete">${I('trash')}Удалить ${live?'шаблон':'черновик'}</button></div></section>`;
}
