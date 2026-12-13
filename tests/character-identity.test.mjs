import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {characterReferenceLabels,sceneCharacterReferences} from '../lib/character-references.mjs';
import {userPart} from '../lib/operations.mjs';

test('three separate cards remain three identities despite identical old image titles',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE character_cards(id TEXT,title TEXT,user_id TEXT,approved_id TEXT,primary_id TEXT)');
  for(const [id,title] of [['dm','DM'],['v','Вилюся'],['t','Таноль']])db.prepare('INSERT INTO character_cards VALUES(?,?,?,?,NULL)').run(id,title,'owner','image-'+id);
  const store={one:(sql,...args)=>db.prepare(sql).get(...args)};
  const ids=['image-dm','image-v','image-t'];const labels=Object.fromEntries(ids.map((id,i)=>[id,{role:'character',label:'Материал '+(i+1)+' — Новый персонаж · main'}]));
  const resolved=characterReferenceLabels(store,'owner',ids,labels);
  assert.deepEqual(ids.map(id=>resolved[id].title),['DM','Вилюся','Таноль']);
  assert.equal(new Set(ids.map(id=>resolved[id].character_id)).size,3);
  const references=ids.map(id=>({id,title:resolved[id].title,...resolved[id]}));
  references.push({...references[1],id:'v-profile',character_view:'profile'});
  const prompt=userPart({description:'Добавь всех выбранных персонажей к дайверу',references});
  const packet=JSON.parse(prompt.split('\n\n').at(-1));
  assert.equal(packet.character_instances.length,3);
  assert.deepEqual(packet.character_instances[1].reference_ids,['image-v','v-profile']);
  assert.match(prompt,/Не объединяй их в одного персонажа/);assert.match(prompt,/главный герой исходной сцены учитывается отдельно/);
  assert.equal(characterReferenceLabels(store,'other-user',ids,labels)['image-v'].character_id,undefined);
  assert.equal(characterReferenceLabels(store,'owner',ids,{'image-v':{role:'style'}})['image-v'].character_id,undefined);
 }finally{db.close();}
});

test('limited references keep the scene and every character, then distribute body and portrait angles fairly',()=>{
 const cards=['a','b','c'].map(id=>({id,approved_id:id+'-main',title:'Персонаж '+id}));
 const views=['profile','full_body_side','three_quarter','full_body_front','full_body'];
 const store={one:(sql,uid,id)=>uid==='owner'?cards.find(c=>c.approved_id===id):undefined,all:(sql,cid)=>views.map(view=>({view,asset_id:cid+'-'+view}))};
 const ids=['scene',...cards.map(c=>c.approved_id)],labels=Object.fromEntries(ids.map(id=>[id,{role:id==='scene'?'source':'character'}]));
 const result=sceneCharacterReferences(store,'owner',ids,labels,10);
 assert.equal(result.references.length,10);assert.deepEqual(result.references.slice(0,4),ids);assert.equal(result.selection.available,19);assert.equal(result.selection.reduced,true);
 assert.deepEqual(result.selection.characters.map(c=>c.used),[3,3,3]);
 for(const c of cards){assert.ok(result.references.includes(c.id+'-full_body'));assert.ok(result.references.includes(c.id+'-three_quarter'));assert.ok(!result.references.includes(c.id+'-profile'));}
 const seven=sceneCharacterReferences(store,'owner',ids,labels,7);assert.deepEqual(seven.selection.characters.map(c=>c.used),[2,2,2]);
 const eight=sceneCharacterReferences(store,'owner',ids,labels,8);assert.deepEqual(eight.selection.characters.map(c=>c.used),[3,2,2]);
 assert.equal(sceneCharacterReferences(store,'owner',ids,labels).references.length,19);
 assert.throws(()=>sceneCharacterReferences(store,'owner',ids,labels,3),/основные изображения всех/);
 const bodyFallback={...store,all:()=>[{view:'profile',asset_id:'profile'},{view:'full_body_side',asset_id:'side'}]};
 assert.deepEqual(sceneCharacterReferences(bodyFallback,'owner',['a-main'],{'a-main':{role:'character'}},2).references,['a-main','side']);
});

test('planner takes one accepted body view per character; incomplete cards continue without invented proportions',()=>{
 const cards=[{id:'a',approved_id:'a-main',title:'A'},{id:'b',approved_id:'b-main',title:'B'}];
 const store={one:(sql,user,id)=>user==='owner'?cards.find(c=>c.approved_id===id):null,all:(sql,cid)=>cid==='a'?[{view:'profile',asset_id:'a-profile'},{view:'full_body_side',asset_id:'a-side'},{view:'full_body',asset_id:'a-body'}]:[]};
 const labels={'a-main':{role:'character'},'b-main':{role:'character'}};
 const expanded=sceneCharacterReferences(store,'owner',['a-main','b-main'],labels,Infinity,{bodyOnly:true});
 assert.deepEqual(expanded.references,['a-main','b-main','a-body']);
 const refs=expanded.references.map(id=>({id,...expanded.labels[id]}));
 const prompt=userPart({description:'Создай сцену',references:refs}),packet=JSON.parse(prompt.split('\n\n').at(-1));
 assert.deepEqual(packet.character_instances[0].proportions_reference_ids,['a-body']);assert.deepEqual(packet.character_instances[1].proportions_reference_ids,[]);
 assert.deepEqual(packet.character_instances[0].appearance_reference_ids,['a-main']);assert.match(prompt,/обязательно используй/);assert.match(prompt,/не блокируй генерацию/);
 assert.equal(sceneCharacterReferences(store,'owner',['b-main'],labels,Infinity,{bodyOnly:true}).references.length,1);
 // Optional body views never replace the scene or another selected identity when the model is full.
 assert.deepEqual(sceneCharacterReferences(store,'owner',['a-main','b-main'],labels,2,{bodyOnly:true}).references,['a-main','b-main']);
 assert.doesNotMatch(userPart({description:'Пейзаж',references:[]}),/proportions_reference_ids/);
});
