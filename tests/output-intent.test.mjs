import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wantsVideo} from '../public/output-intent.js';
test('explicit video requests override an image entry, mere video context does not',()=>{
 for(const text of ['Реалистичное видео: лесная поляна и парашютист','Мне нужно видео с парашютистом','Создай короткое видео','Хочу анимацию кота','Оживи кота на фотографии'])assert.equal(wantsVideo(text),true,text);
 for(const text of ['Картинка как кадр из видео','Создай картинку с видеокамерой','Без видео, только фото','Не нужно видео, хочу картинку'])assert.equal(wantsVideo(text),false,text);
});

test('photographic instructions remain visible and editable in admin without overwriting existing prompts',async()=>{
 const {Store}=await import('../lib/store.mjs');const {mkdtempSync,rmSync}=await import('node:fs');const {join}=await import('node:path');const folder=mkdtempSync(join(process.cwd(),'work','photo-prompt-'));let store;
 try{store=new Store(folder);const original=store.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt;assert.equal(original.split('ФОТОГРАФИЧЕСКАЯ СЪЁМКА 2026-12-12:').length,2);assert.match(original,/ВСЕМ объектам/);assert.match(original,/движение камеры/);store.run("UPDATE assignments SET system_prompt=? WHERE operation='video'",'Моя настройка администратора');store.close();store=new Store(folder);assert.equal(store.one("SELECT system_prompt FROM assignments WHERE operation='video'").system_prompt,'Моя настройка администратора');}finally{store?.close();rmSync(folder,{recursive:true,force:true});}
});
