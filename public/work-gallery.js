import {gallery} from './gallery.js';
import {workItems} from './work-gallery-data.js';
export {workItems};
export function workGallery(stories,{state,E,I,selected,limit=Infinity}){const all=workItems(state,stories),items=[...all.filter(w=>w.active),...all.filter(w=>!w.active&&!w.draft).slice(0,limit)],drafts=all.filter(w=>w.draft).slice(0,limit),draw=(rows,add=false)=>gallery([...(add?[{add:true,id:'image',title:'Новая работа',action:'data-start'}]:[]),...rows.map(w=>({...w,selected:selected===w.id,action:'data-work-choice'}))],E,I,'work-gallery');return draw(items,true)+(drafts.length?`<details class="gallery-drafts"><summary>Черновики · ${all.filter(w=>w.draft).length}</summary>${draw(drafts)}</details>`:'');}
