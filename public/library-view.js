import {libraryLayout} from './library-layout.js';
import {libraryAssets,characterAssetIds} from './character-library.js';

export function libraryView({state,type,scope,search,selected,limit=60,cleanup,E,I,assetCards,storyCards,workPreview='',workPreviewActions='',collectionOptions={}}){
 const allowed=a=>scope==='trash'?a.storage_status==='trash':a.storage_status!=='trash'&&(scope!=='favorite'||a.storage_status==='favorite');
 const cards=(state.characters||[]).filter(c=>{const main=state.assets.find(a=>a.id===(c.approved_id||c.primary_id));return scope!=='trash'&&(!main?scope!=='favorite':allowed(main))&&(!search||c.title.toLowerCase().includes(search.toLowerCase()));});
 const cardIds=new Set((state.characters||[]).flatMap(c=>[...characterAssetIds(c)]));
 const pool=scope==='trash'?state.assets.filter(a=>a.user_id===state.user.id):libraryAssets(state.assets,state.characters).filter(a=>!cardIds.has(a.id));
 const assets=pool.filter(a=>allowed(a)&&(!type||a.kind===type)&&(!search||a.title.toLowerCase().includes(search.toLowerCase()))).sort((a,b)=>Number(b.storage_status==='favorite')-Number(a.storage_status==='favorite'));
 cleanup.selected=new Set([...cleanup.selected].filter(id=>state.assets.some(a=>a.id===id)));
 const characterItems=(!type||type==='character')?cards.map(c=>{const a=state.assets.find(a=>a.id===(c.approved_id||c.primary_id));return a?{...a,title:c.title,kind:'character',character_card_id:c.id}:{id:'character:'+c.id,title:c.title,kind:'character',character_card_id:c.id,created:c.created||c.updated,mime:'image/png'};}).filter(Boolean):[];
 const all=[...characterItems,...assets].sort((a,b)=>Number(b.storage_status==='favorite')-Number(a.storage_status==='favorite')||b.created.localeCompare(a.created)),visible=all.slice(0,limit);cleanup.visible=visible.filter(a=>a.user_id===state.user.id).map(a=>a.id);
 const display=all.find(a=>a.id===selected),archive=scope==='archive';
 return libraryLayout({state,type,scope,search,selected,limit,cleanup,E,I,storyCards,workPreview,workPreviewActions,display,visible,all,archive,collectionOptions});
}
