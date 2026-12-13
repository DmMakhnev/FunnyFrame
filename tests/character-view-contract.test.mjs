import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {Store} from '../lib/store.mjs';
test('the conflicting live character prompt is replaced once and archived without touching other operations',()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','test-character-view-'));let s;
 try{
  s=new Store(dir);s.run("UPDATE assignments SET system_prompt='Покажи персонажа целиком, в три четверти' WHERE operation='character'");
  const other=s.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt;
  s.run("DELETE FROM settings WHERE key='character-view-contract-v2-2026-11-25'");s.close();s=new Store(dir);
  assert.equal(s.setting('character-prompt-before-view-contract-v2-2026-11-25'),'Покажи персонажа целиком, в три четверти');
  assert.match(s.one("SELECT system_prompt FROM assignments WHERE operation='character'").system_prompt,/РЕФЕРЕНС ПЕРСОНАЖА V2/);
  assert.equal(s.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt,other);
  s.run("UPDATE assignments SET system_prompt='Поздняя правка администратора' WHERE operation='character'");s.close();s=new Store(dir);
  assert.equal(s.one("SELECT system_prompt FROM assignments WHERE operation='character'").system_prompt,'Поздняя правка администратора');
 }finally{s?.close();rmSync(dir,{recursive:true,force:true});}
});
