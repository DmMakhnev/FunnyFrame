import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,copyFileSync,existsSync,lstatSync,realpathSync,constants} from 'node:fs';
import {resolve,join,dirname,extname} from 'node:path';

const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const identifier=value=>{if(!/^[a-f0-9]{32}$/.test(value||''))throw Error('Invalid identifier');return value;};
const json=value=>JSON.parse(value||'{}');
function dbAt(directory,readOnly=true){const d=new DatabaseSync(join(directory,'workshop.sqlite'),{readOnly});d.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=10000');return d;}
function mediaFile(directory,name){
 if(!/^(?:[a-f0-9]{32}|seed-[a-z-]+)\.(?:png|jpg|jpeg|mp4)$/.test(name))throw Error('Unexpected media path');
 const root=realpathSync(join(directory,'media')),file=resolve(root,name);
 if(dirname(file)!==root||!lstatSync(file).isFile()||realpathSync(file)!==file)throw Error('Unsafe media file');return file;
}
const fields=['ratio','image_size','resolution','duration','style','quality','fps','description','additional_prompt'];
function generation(db,aid){
 const j=db.prepare("SELECT operation,prompt,payload,connection FROM jobs WHERE asset_id=? AND state='completed' ORDER BY created DESC LIMIT 1").get(aid);if(!j)return null;
 const p=json(j.payload),c=json(j.connection),payload=Object.fromEntries(fields.filter(k=>p[k]!==undefined).map(k=>[k,p[k]]));
 if(p.operation_settings)payload.operation_settings=Object.fromEntries(['image_size','resolution','ratio','duration','quality','fps'].filter(k=>p.operation_settings[k]!==undefined).map(k=>[k,p.operation_settings[k]]));
 return {operation:j.operation,prompt:j.prompt,payload,model:{name:c.name||'Локальный архив',model:c.model||'',provider:c.provider||''}};
}
export function exportFavorites(directory,owner,destination){
 identifier(owner);const target=resolve(destination);if(existsSync(target))throw Error('Export destination must be new');
 const d=dbAt(directory);let manifest;
 try{
  d.exec('BEGIN');const user=d.prepare('SELECT id,login FROM users WHERE id=?').get(owner);if(!user)throw Error('Source owner not found');
  const all=d.prepare('SELECT * FROM assets WHERE user_id=? OR user_id IS NULL').all(owner),assets=new Map(all.map(a=>[a.id,a]));
  const favorites=d.prepare("SELECT a.id FROM assets a JOIN settings s ON s.key='asset-storage:'||?||':'||a.id AND s.value='favorite' WHERE a.user_id=? ORDER BY a.created,a.id").all(owner,owner).map(a=>a.id);
  if(!favorites.length)throw Error('No favorites selected');
  const favoriteSet=new Set(favorites),cards=d.prepare('SELECT * FROM character_cards WHERE user_id=?').all(owner);
  const renders=d.prepare("SELECT r.*,j.asset_id,j.state FROM character_renders r JOIN jobs j ON j.id=r.job_id JOIN character_cards c ON c.id=r.card_id WHERE c.user_id=?").all(owner);
  const selected=new Set(cards.filter(c=>[c.approved_id,c.primary_id,...JSON.parse(c.sources),...renders.filter(r=>r.card_id===c.id).map(r=>r.asset_id)].some(id=>favoriteSet.has(id))).map(c=>c.id));
  let changed=true;while(changed){changed=false;for(const c of cards)if(selected.has(c.id)&&c.variant_of&&!selected.has(c.variant_of)&&cards.some(p=>p.id===c.variant_of)){selected.add(c.variant_of);changed=true;}}
  const ids=new Set(favorites),pickedCards=cards.filter(c=>selected.has(c.id)),pickedRenders=[];
  for(const c of pickedCards){
   for(const aid of [c.approved_id,c.primary_id,...JSON.parse(c.sources)].filter(Boolean)){if(!assets.has(aid))throw Error('Character dependency is missing: '+c.title+' / '+aid);ids.add(aid);}
   for(const r of renders.filter(r=>r.card_id===c.id&&r.state==='completed'&&assets.has(r.asset_id)&&(r.accepted||r.asset_id===c.approved_id||favoriteSet.has(r.asset_id)))){
    ids.add(r.asset_id);if(r.base_id){if(!assets.has(r.base_id))throw Error('Character base is missing: '+c.title);ids.add(r.base_id);}
    pickedRenders.push({id:r.id,card_id:r.card_id,view:r.view,base_id:r.base_id,asset_id:r.asset_id,accepted:r.accepted,created:r.created});
   }
  }
  const entries=[...ids].map(aid=>{const a=assets.get(aid);if(!a)throw Error('Selected asset is missing: '+aid);const file=mediaFile(directory,a.path),stat=lstatSync(file);return {...a,generation:generation(d,aid),sha256:digest(file),bytes:stat.size};});
  const cleanCards=pickedCards.map(c=>({id:c.id,story_id:c.story_id,title:c.title,note:c.note,style:c.style,sources:JSON.parse(c.sources),primary_id:c.primary_id,approved_id:c.approved_id,variant_of:selected.has(c.variant_of)?c.variant_of:null,created:c.created,updated:c.updated,concept:{state:'completed',...(json(c.concept).prompt?{prompt:json(c.concept).prompt}:{}),...(json(c.concept).request?{request:json(c.concept).request}:{})}}));
  manifest={format:'funnyframe-favorites-v1',source:user,exported:new Date().toISOString(),favorites,cards:cleanCards,renders:pickedRenders,assets:entries};d.exec('COMMIT');
 }finally{d.close();}
 mkdirSync(join(target,'media'),{recursive:true});
 for(const a of manifest.assets){copyFileSync(mediaFile(directory,a.path),join(target,'media',a.path),constants.COPYFILE_EXCL);if(digest(join(target,'media',a.path))!==a.sha256)throw Error('Source changed during export');}
 writeFileSync(join(target,'manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600});return transferSummary(manifest);
}
export function transferSummary(m){const byKind={};for(const id of m.favorites){const a=m.assets.find(a=>a.id===id);byKind[a.kind]=(byKind[a.kind]||0)+1;}return {favorites:m.favorites.length,byKind,cards:m.cards.length,renders:m.renders.length,files:m.assets.length,dependency_files:m.assets.length-m.favorites.length,bytes:m.assets.reduce((n,a)=>n+a.bytes,0),characters:m.cards.map(c=>c.title)};}
function bundleAt(folder){const m=json(readFileSync(join(folder,'manifest.json'),'utf8'));if(m.format!=='funnyframe-favorites-v1')throw Error('Unknown transfer format');identifier(m.source.id);for(const a of m.assets){identifier(a.id);const file=mediaFile(folder,a.path);if(lstatSync(file).size!==a.bytes||digest(file)!==a.sha256)throw Error('Transfer checksum failed: '+a.id);}return m;}
const mapped=(m,owner,kind,id)=>createHash('sha256').update('favorites-v1:'+m.source.id+':'+owner+':'+kind+':'+id).digest('hex').slice(0,32);
const ledgerKey=(m,owner)=>'favorites-import:v1:'+m.source.id+':'+owner;
export function inspectFavoritesImport(directory,owner,folder){
 identifier(owner);const m=bundleAt(folder),d=dbAt(directory);try{if(!d.prepare('SELECT id FROM users WHERE id=?').get(owner))throw Error('Target owner not found');const ledger=d.prepare('SELECT value FROM settings WHERE key=?').get(ledgerKey(m,owner));return {...transferSummary(m),already_imported:!!ledger};}finally{d.close();}
}
export function importFavorites(directory,owner,folder){
 identifier(owner);const m=bundleAt(folder),d=dbAt(directory,false),map=(kind,id)=>id?mapped(m,owner,kind,id):null;
 const manifestHash=digest(join(folder,'manifest.json')),key=ledgerKey(m,owner);
 try{
  if(!d.prepare('SELECT id FROM users WHERE id=?').get(owner))throw Error('Target owner not found');
  const previous=d.prepare('SELECT value FROM settings WHERE key=?').get(key);
  if(previous){if(json(previous.value).manifestHash!==manifestHash)throw Error('A different selection was already imported; review before adding another');return verifyFavoritesImport(directory,owner,folder);}
  if(!existsSync(join(directory,'maintenance.flag')))throw Error('Enable maintenance before importing');
  const tables=[['assets',m.assets,'asset'],['character_cards',m.cards,'card'],['character_renders',m.renders,'render']];
  for(const [table,rows,kind] of tables)for(const row of rows)if(d.prepare('SELECT id FROM '+table+' WHERE id=?').get(map(kind,row.id)))throw Error('Target ID collision; no existing data will be overwritten');
  for(const a of m.assets){const name=map('asset',a.id)+extname(a.path),target=join(directory,'media',name);if(existsSync(target)){if(digest(target)!==a.sha256)throw Error('Target media collision');}else copyFileSync(mediaFile(folder,a.path),target,constants.COPYFILE_EXCL);if(digest(target)!==a.sha256)throw Error('Target copy verification failed');}
  d.exec('BEGIN IMMEDIATE');
  try{
   const cardForAsset=new Map();for(const c of m.cards){for(const id of [c.approved_id,c.primary_id,...c.sources].filter(Boolean))if(!cardForAsset.has(id))cardForAsset.set(id,c);for(const r of m.renders.filter(r=>r.card_id===c.id))cardForAsset.set(r.asset_id,c);}
   const storyForAsset=a=>cardForAsset.has(a.id)?map('story',cardForAsset.get(a.id).story_id):map('asset-story',a.id);
   const stories=new Map();for(const c of m.cards)stories.set(map('story',c.story_id),{title:c.title,created:c.created});for(const a of m.assets)if(!cardForAsset.has(a.id))stories.set(storyForAsset(a),{title:a.title,created:a.created});
   for(const [id,s] of stories){if(d.prepare('SELECT id FROM stories WHERE id=?').get(id))throw Error('Story ID collision');d.prepare('INSERT INTO stories(id,user_id,title,note,draft,created,updated) VALUES(?,?,?,?,?,?,?)').run(id,owner,s.title,'Перенесено из локального избранного','{}',s.created,s.created);}
   const favorites=new Set(m.favorites),included=new Set(m.assets.map(a=>a.id));
   for(const a of m.assets){
    const aid=map('asset',a.id);d.prepare('INSERT INTO assets(id,user_id,kind,title,description,group_id,selected,path,mime,ratio,parent_id,style,rating,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(aid,owner,a.kind,a.title,a.description,map('group',a.group_id),a.selected,aid+extname(a.path),a.mime,a.ratio,included.has(a.parent_id)?map('asset',a.parent_id):null,a.style,a.rating,a.created);
    d.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('asset-storage:'+owner+':'+aid,favorites.has(a.id)?'favorite':'saved');
    const story=storyForAsset(a);d.prepare('INSERT INTO story_assets(story_id,asset_id) VALUES(?,?)').run(story,aid);
    const g=a.generation,payload={...(g?.payload||{}),imported_from:{source:m.source.id,asset_id:a.id,created:a.created},description:g?.payload?.description||a.description||a.title};
    d.prepare('INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,cost,cost_state,asset_id,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(map('job',a.id),owner,story,g?.operation||(a.mime.startsWith('video/')?'video':a.kind==='character'?'character':'image'),'completed',g?.prompt||'',JSON.stringify(payload),JSON.stringify({name:'Локальный архив · '+(g?.model?.name||'Импорт'),model:g?.model?.model||'',provider:g?.model?.provider||'',imported:true}),0,0,'confirmed',aid,a.created,a.created,'favorites-import-'+aid);
   }
   for(const c of m.cards){d.prepare('INSERT INTO character_cards(id,user_id,story_id,title,note,style,sources,primary_id,approved_id,revision,created,updated,batch,concept,variant_of) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(map('card',c.id),owner,map('story',c.story_id),c.title,c.note,c.style,JSON.stringify(c.sources.map(id=>map('asset',id))),map('asset',c.primary_id),map('asset',c.approved_id),1,c.created,c.updated,'{}',JSON.stringify(c.concept),map('card',c.variant_of));for(const aid of [...c.sources,c.primary_id,c.approved_id,...m.renders.filter(r=>r.card_id===c.id).map(r=>r.asset_id)].filter(Boolean))d.prepare('INSERT OR IGNORE INTO story_assets(story_id,asset_id) VALUES(?,?)').run(map('story',c.story_id),map('asset',aid));}
   for(const r of m.renders)d.prepare('INSERT INTO character_renders(id,card_id,view,base_id,job_id,accepted,created) VALUES(?,?,?,?,?,?,?)').run(map('render',r.id),map('card',r.card_id),r.view,map('asset',r.base_id),map('job',r.asset_id),r.accepted,r.created);
   d.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(key,JSON.stringify({manifestHash,imported:new Date().toISOString(),assets:m.assets.map(a=>map('asset',a.id)),cards:m.cards.map(c=>map('card',c.id))}));d.exec('COMMIT');
  }catch(e){d.exec('ROLLBACK');throw e;}
 }finally{d.close();}
 return verifyFavoritesImport(directory,owner,folder);
}
export function verifyFavoritesImport(directory,owner,folder){
 const m=bundleAt(folder),d=dbAt(directory),map=(kind,id)=>mapped(m,owner,kind,id);try{
  for(const a of m.assets){const row=d.prepare('SELECT * FROM assets WHERE id=? AND user_id=?').get(map('asset',a.id),owner);if(!row||digest(mediaFile(directory,row.path))!==a.sha256)throw Error('Imported file verification failed: '+a.id);if(m.favorites.includes(a.id)&&d.prepare('SELECT value FROM settings WHERE key=?').get('asset-storage:'+owner+':'+row.id)?.value!=='favorite')throw Error('Favorite mark missing');}
  for(const c of m.cards){const row=d.prepare('SELECT * FROM character_cards WHERE id=? AND user_id=?').get(map('card',c.id),owner);if(!row||row.approved_id!==(c.approved_id?map('asset',c.approved_id):null)||JSON.stringify(JSON.parse(row.sources))!==JSON.stringify(c.sources.map(id=>map('asset',id))))throw Error('Character card verification failed');}
  for(const r of m.renders){const row=d.prepare('SELECT r.*,j.asset_id,j.state FROM character_renders r JOIN jobs j ON j.id=r.job_id WHERE r.id=?').get(map('render',r.id));if(!row||row.asset_id!==map('asset',r.asset_id)||row.card_id!==map('card',r.card_id)||row.accepted!==r.accepted||row.state!=='completed')throw Error('Character reference verification failed');}
  if(d.prepare('PRAGMA foreign_key_check').all().length)throw Error('Database reference integrity failed');
  return {ok:true,...transferSummary(m),asset_ids:m.favorites.map(id=>map('asset',id)),card_ids:m.cards.map(c=>map('card',c.id))};
 }finally{d.close();}
}
