import {collectionLayout} from './collection-layout.js';
import {photoPreview} from './photo-workspace.js';
import {gallery} from './gallery.js';
import {storageMeter} from './material-storage.js';
import {cleanupToolbar} from './library-cleanup.js';
export function libraryLayout({state,type,scope,search,selected,limit,cleanup,E,I,storyCards,workPreview,workPreviewActions='',display,visible,all,archive,collectionOptions={}}){
 const owned=display?.user_id===state.user.id;
 const previewActions=archive?workPreviewActions:display?`<div class="gallery-preview-actions">${owned?`<button class="button secondary small" data-gallery-variant="${display.id}">Ещё вариант</button>`:''}${display.character_card_id?`<button class="button secondary small" data-character-open="${display.character_card_id}">Открыть персонажа</button>`:''}${display.mime.startsWith('image/')?`<button class="button secondary small" data-gallery-edit="${display.id}">Изменить</button><button class="button secondary small" data-gallery-animate="${display.id}">Оживить</button>`:''}${owned?`<button class="text-button" data-gallery-trash="${display.id}">${scope==='trash'?'Удалить':'В корзину'}</button>`:''}</div>`:'';
 const preview=archive?workPreview||'':display?`<section class="library-preview">${photoPreview({source:display,display,draft:{},E,I})}</section>`:'';
 const scopes=`<div class="tabs storage-scopes">${[['saved','Библиотека'],['favorite','★ Избранное'],['trash','Корзина'],['archive','Архив работ']].map(([id,label])=>`<button class="tab ${scope===id?'active':''}" data-library-scope="${id}">${label}</button>`).join('')}</div>`;
 const searchField=`<label class="search-field"><span class="sr-only">Найти по названию</span><input id="library-search" placeholder="Найти по названию…" value="${E(search)}" type="search"></label>`;
 const add=scope==='saved'?{add:true,id:({character:'character',setting:'setting',illustration:'image',animation:'video'})[type]||'upload-library',action:type?'data-start':'data-action',title:({character:'Новый персонаж',setting:'Новая обстановка',illustration:'Новая картинка',animation:'Новое видео'})[type]||'Добавить материал'}:null;
 const tiles=gallery([...(add?[add]:[]),...visible.map(a=>({id:a.url?a.id:a.character_card_id,title:a.title,cover:a.url?a:null,draft:!a.url,action:a.url?'data-asset':'data-character-open',selected:selected===a.id,favorite:a.storage_status==='favorite',selectable:cleanup.active&&a.user_id===state.user.id,checked:cleanup.selected.has(a.id)}))],E,I);
 const controls=scopes+(archive?'':`<div class="tabs library-types">${[['','Всё'],['character','Персонажи'],['setting','Обстановки'],['illustration','Иллюстрации'],['animation','Анимации']].map(([id,label])=>`<button class="tab ${type===id?'active':''}" data-type="${id}">${label}</button>`).join('')}</div>`);
 const actions=archive?'':`<button class="text-button collection-select" data-action="library-enter-selection">Выбрать материалы</button>${searchField}`;
 const status=archive?'':storageMeter(state.storage)+(cleanup.active?cleanupToolbar(cleanup.selected.size,{trash:scope==='trash'}):'');
 const materials=archive?storyCards(state.stories):tiles+(all.length>limit?'<button class="button secondary small" data-library-more>Показать ещё 60</button>':'');
 return '<div class="page-head collection-heading"><h1>Моя библиотека</h1><button class="text-button" data-nav="home">← На главную</button></div>'+collectionLayout({key:'library:'+scope+':'+type+':'+search,preview,previewActions,controls,actions,status,materials,...collectionOptions,E});
}
