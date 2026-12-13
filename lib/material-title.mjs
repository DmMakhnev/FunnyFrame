import {fail} from './store.mjs';

export function primaryResult(s,userId,storyId){return s.one("SELECT a.* FROM jobs j JOIN assets a ON a.id=j.asset_id WHERE j.user_id=? AND j.story_id=? AND j.state='completed' ORDER BY j.created DESC,j.id DESC LIMIT 1",userId,storyId);}

// Renaming never changes prompts, filenames, dates or the identity of a material.
// A reference to a file does not make the referencing work its owner.
export function renameMaterial(s,userId,assetId,title,{skipTemplate=null}={}){
 const a=s.one('SELECT * FROM assets WHERE id=? AND user_id=?',assetId,userId);if(!a)throw fail('Материал не найден',404);
 const name=String(title||'').trim().slice(0,120);if(!name)throw fail('Укажите название');
 s.run('UPDATE assets SET title=? WHERE id=? AND user_id=?',name,a.id,userId);
 const stories=s.all("SELECT DISTINCT story_id FROM jobs WHERE user_id=? AND asset_id=? AND story_id IS NOT NULL AND state='completed'",userId,a.id);
 for(const {story_id} of stories)if(primaryResult(s,userId,story_id)?.id===a.id)s.run('UPDATE stories SET title=? WHERE id=? AND user_id=?',name,story_id,userId);
 if(!s.one("SELECT name FROM sqlite_master WHERE type='table' AND name='templates'"))return;
 for(const r of s.all('SELECT id,revision,draft,published FROM templates WHERE deleted IS NULL')){
  if(r.id===skipTemplate)continue;
  const d=JSON.parse(r.draft),p=r.published?JSON.parse(r.published):null,oldPublished=p?.title;let changed=false;
  if(p?.sample?.source_id===a.id&&!p.separate_name){if(p.title!==name||p.sample.title!==name){p.title=name;p.sample.title=name;changed=true;}}
  if(d.sample?.source_id===a.id&&!d.separate_name){
   // Preserve the proposed name in an explicitly saved, unfinished draft.
   const pending=d.title!==oldPublished&&d.title!==a.title;
   if(!pending&&d.title!==name){d.title=name;changed=true;}
   if(d.sample.title!==name){d.sample.title=name;changed=true;}
  }
  if(changed)s.run('UPDATE templates SET draft=?,published=?,revision=revision+1 WHERE id=?',JSON.stringify(d),p?JSON.stringify(p):null,r.id);
 }
}

export function repairTemplateTitles(s){
 if(s.setting('template-title-link-v1'))return;
 s.transaction(()=>{
  const rows=s.all('SELECT id,published FROM templates WHERE deleted IS NULL AND published IS NOT NULL'),byAsset=new Map();
  for(const r of rows){const p=JSON.parse(r.published);if(!['image','video'].includes(p.type)||p.separate_name)continue;const aid=p.sample?.source_id;if(!aid)continue;if(!byAsset.has(aid))byAsset.set(aid,[]);byAsset.get(aid).push(p);}
  for(const [aid,items] of byAsset){if(new Set(items.map(p=>p.title)).size!==1)continue;const a=s.one('SELECT user_id FROM assets WHERE id=?',aid);if(a?.user_id)renameMaterial(s,a.user_id,aid,items[0].title);}
  s.set('template-title-link-v1','1');
 });
}
