import {collectionLayout} from './collection-layout.js';
import {gallery} from './gallery.js';
import {photoPreview} from './photo-workspace.js';
import {libraryAssets} from './character-library.js';
const categories=[['','Всё'],['character','Персонажи'],['setting','Обстановки'],['illustration','Иллюстрации'],['animation','Анимации']];

export function createLibraryPicker({assets,characters=[],selected=[],blocked=[],limit=5,...options}){
  assets=libraryAssets(assets,characters);
  assets=assets.filter(a=>options.allowVideo?/^(image\/(png|jpeg)|video\/)/.test(a.mime):/^image\/(png|jpeg)$/.test(a.mime));
  const allowed=new Set(assets.map(a=>a.id)),unavailable=new Set(blocked);
  return {...options,assets,blocked:unavailable,limit,mode:options.mode==='list'?'list':'tiles',search:'',filter:'',page:0,preview:null,selected:new Set(selected.filter(id=>allowed.has(id)&&!unavailable.has(id)))};
}
export function selectLibraryItem(picker,id,checked){
  if(picker.blocked.has(id)||!picker.assets.some(a=>a.id===id))return false;
  if(!checked){picker.selected.delete(id);return true;}
  if(picker.limit===1){picker.selected.clear();picker.selected.add(id);return true;}
  if(!picker.selected.has(id)&&picker.selected.size>=picker.limit)return false;
  picker.selected.add(id);return true;
}
export function libraryPickerView(picker,{E,I}){
  const visible=picker.assets.filter(a=>(!picker.filter||a.kind===picker.filter)&&(!picker.search||a.title.toLocaleLowerCase().includes(picker.search.toLocaleLowerCase())));
  const filters=categories.filter(([kind])=>kind!=='animation'||picker.allowVideo);
  const pageSize=40,pages=Math.max(1,Math.ceil(visible.length/pageSize)),page=Math.max(0,Math.min(pages-1,picker.page||0));
  const preview=picker.assets.find(a=>a.id===picker.preview);
  const cards=visible.slice(page*pageSize,(page+1)*pageSize).map(a=>({id:a.id,title:a.title,cover:a,action:'data-library-preview',selected:a.id===picker.preview,selectable:true,choiceAction:'data-library-choice',checked:picker.selected.has(a.id),disabled:picker.blocked.has(a.id),status:picker.blocked.has(a.id)?'Уже в работе':''}));
  const controls=`<div class="tabs library-picker-tabs" role="tablist" aria-label="Категории материалов">${filters.map(([kind,label])=>`<button role="tab" aria-selected="${picker.filter===kind}" class="tab ${picker.filter===kind?'active':''}" data-library-filter="${kind}">${label}</button>`).join('')}</div>`;
  const actions=`<label class="search-field"><span class="sr-only">Найти по названию</span><input id="library-picker-search" type="search" placeholder="Найти по названию…" value="${E(picker.search||'')}"></label>`;
  const previewActions=`${preview?`<button class="button secondary picker-current-choice" data-library-toggle="${E(preview.id)}" aria-pressed="${picker.selected.has(preview.id)}" ${picker.blocked.has(preview.id)?'disabled':''}>${picker.blocked.has(preview.id)?'Уже в работе':picker.selected.has(preview.id)?'Убрать из выбранного':'Выбрать этот материал'}</button>`:''}<div class="library-picker-confirm"><span data-library-count aria-live="polite">Выбрано: ${picker.selected.size}${Number.isFinite(picker.limit)?' из '+picker.limit:''}</span><button class="button" data-action="library-picker-apply" ${!picker.selected.size?'disabled':''}>Добавить выбранные</button></div>`;
  const materials=gallery(cards,E,I)+(pages>1?`<nav class="template-pages" aria-label="Страницы материалов"><button data-library-page="${page-1}" ${!page?'disabled':''}>← Назад</button><span>${page+1} / ${pages}</span><button data-library-page="${page+1}" ${page+1>=pages?'disabled':''}>Далее →</button></nav>`:'')+(!visible.length?'<p class="library-picker-empty">В этой категории пока нет подходящих материалов.</p>':'');
  return `<div class="library-picker-body"><div class="modal-head"><h2 id="library-picker-title">Материалы библиотеки</h2><button data-action="close-modal" aria-label="Закрыть">${I('close')}</button></div>${collectionLayout({key:'picker:'+picker.purpose+':'+picker.filter+':'+(picker.search||'')+':'+page,preview:preview?`<section class="library-picker-preview">${photoPreview({display:preview,draft:{},E,I,titleEditable:false})}</section>`:'',previewActions,controls,actions,materials,mode:picker.mode,collapsible:false,E})}</div>`;
}
