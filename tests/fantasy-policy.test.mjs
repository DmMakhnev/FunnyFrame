import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../lib/store.mjs';

test('fantasy prompt update preserves editable instructions and applies once on existing and new installs',()=>{
 const dir=mkdtempSync(join(tmpdir(),'fantasy-policy-'));let s;
 try{
 s=new Store(dir);for(const op of ['direct_fantasy','plan','image_edit','video'])assert.match(s.one('SELECT system_prompt FROM assignments WHERE operation=?',op).system_prompt,/ФОТОГРАФИЧЕСКАЯ ФАНТАЗИЯ/);
 s.run("UPDATE assignments SET system_prompt='Моя инструкция',revision=10 WHERE operation='direct_fantasy'");s.run("DELETE FROM settings WHERE key='fantasy-photographic-2026-11-22'");s.db.close();
 s=new Store(dir);const row=s.one("SELECT system_prompt,revision FROM assignments WHERE operation='direct_fantasy'");assert.match(row.system_prompt,/^Моя инструкция/);assert.match(row.system_prompt,/ФОТОГРАФИЧЕСКАЯ ФАНТАЗИЯ/);assert.equal(row.revision,11);s.db.close();
 s=new Store(dir);assert.deepEqual({...s.one("SELECT system_prompt,revision FROM assignments WHERE operation='direct_fantasy'")},{...row});
 }finally{s?.db.close();rmSync(dir,{recursive:true,force:true});}
});

test('metamorphosis instructions reach every video route and minimal changes retain the principal scene',()=>{
 const dir=mkdtempSync(join(tmpdir(),'metamorphosis-policy-'));let s;try{
 s=new Store(dir);for(const op of ['direct_fantasy','plan','plan_fantasy','plan_dream','prompt_video','video'])assert.match(s.one('SELECT system_prompt FROM assignments WHERE operation=?',op).system_prompt,/ЗАВЕРШЕНИЕ МЕТАМОРФОЗЫ 2026-11-22/);
 assert.match(s.one("SELECT system_prompt FROM assignments WHERE operation='direct_fantasy'").system_prompt,/один небольшой аспект/);
 const old=s.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt;s.db.close();s=new Store(dir);assert.equal(s.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt,old);
 }finally{s?.db.close();rmSync(dir,{recursive:true,force:true});}
});

test('director logic replacement backs up the previous prompt and does not overwrite later admin edits',()=>{
 const dir=mkdtempSync(join(tmpdir(),'director-logic-'));let s;try{s=new Store(dir);s.run("UPDATE assignments SET system_prompt='Предыдущая настройка' WHERE operation='direct_fantasy'");s.run("DELETE FROM settings WHERE key='director-logic-v2-2026-11-22'");s.db.close();s=new Store(dir);assert.equal(s.setting('director-prompt-before-logic-v2-2026-11-22'),'Предыдущая настройка');assert.match(s.one("SELECT system_prompt FROM assignments WHERE operation='direct_fantasy'").system_prompt,/ПОРЯДОК ПОСТАНОВКИ 2026-11-22.v2/);s.run("UPDATE assignments SET system_prompt='Новая правка админа' WHERE operation='direct_fantasy'");s.db.close();s=new Store(dir);assert.equal(s.one("SELECT system_prompt FROM assignments WHERE operation='direct_fantasy'").system_prompt,'Новая правка админа');}finally{s?.db.close();rmSync(dir,{recursive:true,force:true});}
});
