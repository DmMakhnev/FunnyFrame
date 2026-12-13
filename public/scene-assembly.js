import {photoPreview} from './photo-workspace.js';
export function sceneAssembly({state,draft,E,I}){
 const source=state.assets.find(a=>a.id===draft.references?.[0]),refs=(draft.materials||[]).map(m=>state.assets.find(a=>a.id===m.id)).filter(Boolean);
 const large=source?`<img src="${source.url}" alt="${E(source.title)}">`:`<span>${I('plus')}<strong>Куда вставить</strong><small>Обстановку можно описать словами</small></span>`;
 const selected=[source,...refs].find(a=>a?.id===draft.assembly_preview);
 const ribbon=`<div class="photo-ribbon assembly-ribbon"><button class="assembly-summary ${!selected?'active':''}" data-action="assembly-summary" aria-label="Посмотреть сборку">${I('image')}Сборка</button>${[source,...refs].filter(Boolean).map(a=>`<button data-assembly-preview="${a.id}" aria-pressed="${selected?.id===a.id}" title="${E(a.title)}"><img src="${a.url}" alt="${E(a.title)}"></button>`).join('')}</div>`;
 if(selected)return photoPreview({source:selected,display:selected,draft,E,I})+ribbon;
 return `<section class="scene-assembly" aria-label="Материалы для сборки сцены"><div class="assembly-stage"><button class="assembly-main" data-action="process-choose" title="Выбрать обстановку">${large}</button>${source?'<button class="assembly-remove" data-action="assembly-remove-source" aria-label="Убрать основную картинку">×</button>':''}<div class="assembly-refs">${refs.map(a=>`<button data-assembly-preview="${a.id}" title="${E(a.title)}"><img src="${a.url}" alt="${E(a.title)}"></button>`).join('')}<button data-action="process-add-material" data-material-scope="materials" title="Добавить персонажа или материал">${I('plus')}<small>Кого добавить</small></button></div></div>${ribbon}</section>`;
}
