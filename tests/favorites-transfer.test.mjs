import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,now} from '../lib/store.mjs';
import {exportFavorites,inspectFavoritesImport,importFavorites,verifyFavoritesImport} from '../lib/favorites-transfer.mjs';

test('favorites transfer expands character sources, accepted views and parent cards, omits secrets and unrelated work, and imports once without billing or replacing data',async()=>{
 const root=mkdtempSync(join(process.cwd(),'work','favorites-test-')),source=createApp({directory:join(root,'source')}),target=createApp({directory:join(root,'target')});
 for(const app of [source,target]){app.jobs.stopped=true;app.workflows.stopped=true;}
 const src=source.store,dst=target.store,uid=id(),tid=id();
 try{
  for(const [db,u] of [[src,uid],[dst,tid]])db.run('INSERT INTO users(id,login,password,spent,reserved,created) VALUES(?,?,?,?,?,?)',u,u,'password-must-not-transfer',321,17,now());
  const asset=(title,kind='character')=>{const aid=id(),path=aid+(kind==='animation'?'.mp4':'.png');writeFileSync(join(src.directory,'media',path),title);src.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,created) VALUES(?,?,?,?,?,?,?,?,?)',aid,uid,kind,title,aid,path,kind==='animation'?'video/mp4':'image/png','4:3',now());return aid;};
  const main=asset('main'),profile=asset('profile'),original=asset('original'),variant=asset('variant'),video=asset('video','animation'),unused=asset('unused');
  const card=(title,approved,sources=[],parent=null)=>{const cid=id(),story=id();src.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',story,uid,title,now(),now());src.run('INSERT INTO character_cards(id,user_id,story_id,title,sources,approved_id,primary_id,created,updated,variant_of,concept,batch) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',cid,uid,story,title,JSON.stringify(sources),approved,sources[0]||null,now(),now(),parent,'{"state":"launch","prompt":"a bear"}','{"state":"active"}');return {id:cid,story};};
  const parent=card('Parent',main,[original]),child=card('Child',variant,[],parent.id);
  for(const [c,aid,view,base] of [[parent,main,'main',null],[parent,profile,'profile',main],[child,variant,'main',null]]){
   const jid=id();src.run('INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,cost,cost_state,asset_id,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',jid,uid,c.story,'character','completed','preserved prompt',JSON.stringify({description:'preserved idea',ratio:'4:3',image_size:'2K',api_key:'payload-secret-must-not-transfer'}),JSON.stringify({name:'Seedream',model:'test',secret:'provider-secret-must-not-transfer',base_url:'https://example.test'}),20,20,'confirmed',aid,now(),now(),id());
   src.run('INSERT INTO character_renders(id,card_id,view,base_id,job_id,accepted,created) VALUES(?,?,?,?,?,?,?)',id(),c.id,view,base,jid,1,now());
  }
  for(const aid of [variant,video])src.set('asset-storage:'+uid+':'+aid,'favorite');
  const bundle=join(root,'bundle'),summary=exportFavorites(src.directory,uid,bundle);assert.equal(summary.favorites,2);assert.equal(summary.cards,2);assert.equal(summary.files,5);assert.equal(summary.renders,3);
  const manifest=readFileSync(join(bundle,'manifest.json'),'utf8');for(const secret of ['provider-secret','payload-secret','password-must-not-transfer'])assert.ok(!manifest.includes(secret));assert.ok(!JSON.parse(manifest).assets.some(a=>a.id===unused));
  const before=dst.one('SELECT * FROM users WHERE id=?',tid),baselineAssets=dst.one('SELECT COUNT(*) n FROM assets').n,baselineCards=dst.one('SELECT COUNT(*) n FROM character_cards').n;
  assert.equal(inspectFavoritesImport(dst.directory,tid,bundle).already_imported,false);assert.throws(()=>importFavorites(dst.directory,tid,bundle),/maintenance/);
  writeFileSync(join(dst.directory,'maintenance.flag'),'');const report=importFavorites(dst.directory,tid,bundle);assert.ok(report.ok);assert.equal(report.asset_ids.length,2);assert.equal(dst.one('SELECT COUNT(*) n FROM assets').n,baselineAssets+5);assert.equal(dst.one('SELECT COUNT(*) n FROM character_cards').n,baselineCards+2);assert.deepEqual(dst.one('SELECT * FROM users WHERE id=?',tid),before);
  assert.equal(dst.one("SELECT COUNT(*) n FROM jobs WHERE user_id=? AND (state!='completed' OR cost!=0 OR estimate!=0 OR cost_state!='confirmed')",tid).n,0);
  assert.equal(dst.one("SELECT COUNT(*) n FROM settings WHERE key LIKE ? AND value='favorite'",'asset-storage:'+tid+':%').n,2);
  assert.ok(target.characters.list({id:tid}).every(c=>c.concept.state==='completed'&&c.batch.state===undefined));
  const importedParent=target.characters.list({id:tid}).find(c=>c.title==='Parent');assert.ok(importedParent.sources.length===1);assert.ok(importedParent.renders.some(r=>r.view==='profile'&&r.accepted));
  assert.equal(importFavorites(dst.directory,tid,bundle).ok,true);assert.equal(dst.one('SELECT COUNT(*) n FROM assets').n,baselineAssets+5);assert.deepEqual(dst.one('SELECT * FROM users WHERE id=?',tid),before);assert.ok(verifyFavoritesImport(dst.directory,tid,bundle).ok);
  writeFileSync(join(bundle,'media',JSON.parse(manifest).assets[0].path),'corrupted');assert.throws(()=>verifyFavoritesImport(dst.directory,tid,bundle),/checksum/);
 }finally{await source.close();await target.close();rmSync(root,{recursive:true,force:true});}
});
