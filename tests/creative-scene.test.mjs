import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../lib/store.mjs';
import {creativeExecutionPacket} from '../lib/creative-scene.mjs';
import {parseCreativeBrief} from '../lib/creative-fantasy.mjs';
import {animationDescription} from '../public/creative-brief.js';

const brief={schema_version:1,title:'Байк',intent:'Просыпается',anchors:['Байк'],transformation:'Вилка сжимается',development:['Ветер','Поворот руля','Ветер продолжается'],ending:'Байк покачивается',constraints:['Не едет']};
test('living scene requires ordinary motion for new briefs, accepts legacy and preserves every approved field',()=>{
 assert.throws(()=>parseCreativeBrief(JSON.stringify(brief),{requireLivingScene:true}));
 assert.deepEqual(parseCreativeBrief(JSON.stringify(brief)),brief);
 const b=parseCreativeBrief(JSON.stringify({...brief,baseline_motion:'Листья движутся',duration_request:10}),{requireLivingScene:true,durations:[5,10]});
 const text=creativeExecutionPacket(b,{duration:10,request:'Сохрани старые тона'}),packet=JSON.parse(text);
 assert.deepEqual(packet.accepted_brief,b);assert.equal(packet.duration_seconds,10);assert.equal(packet.user_request,'Сохрани старые тона');
 assert.match(animationDescription(text+'\n\nУточнение: медленнее'),/Листья движутся/);assert.match(animationDescription(text+'\n\nУточнение: медленнее'),/медленнее/);assert.doesNotMatch(animationDescription(text),/executor_rules/);
 assert.throws(()=>parseCreativeBrief(JSON.stringify({...b,duration_request:11}),{durations:[5,10]}));
 assert.throws(()=>creativeExecutionPacket({...b,ending:'x'.repeat(17000)},{duration:10}));
});

test('contract installation backs up admin prompts, applies once and preserves later edits',()=>{
 const dir=mkdtempSync(join(tmpdir(),'living-scene-'));let s;
 try{
  s=new Store(dir);s.run("DELETE FROM settings WHERE key='creative-scene-contract-2026-11-24'");s.run("UPDATE assignments SET system_prompt='Моя настройка',revision=40 WHERE operation='video'");s.db.close();
  s=new Store(dir);assert.equal(s.setting('creative-scene-before-2026-11-24-video'),'Моя настройка');const a=s.one("SELECT system_prompt,revision FROM assignments WHERE operation='video'");assert.match(a.system_prompt,/^Моя настройка/);assert.match(a.system_prompt,/КОНТРАКТ ЖИВОЙ СЦЕНЫ/);assert.equal(a.revision,41);
  s.run("UPDATE assignments SET system_prompt='Правка администратора' WHERE operation='video'");s.db.close();s=new Store(dir);assert.equal(s.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt,'Правка администратора');
 }finally{s?.db.close();rmSync(dir,{recursive:true,force:true});}
});
