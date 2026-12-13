import{test}from'node:test';import assert from'node:assert/strict';import{characterConceptSnapshot,characterConceptChanged,characterDescriptionDialog}from'../public/character-card.js';
test('a new local character edit is isolated from the completed previous generation during polling',()=>{
 const c={id:'card',note:'',concept:{key:'old-key',state:'completed',job_id:'old-job',mode:'change',applied_id:'card',prompt:'Прежний запрос'}};
 const snapshot=characterConceptSnapshot(c,true);assert.equal(snapshot.signature,characterConceptSnapshot(c).signature);assert.deepEqual(snapshot.card.concept,{});
 const html=characterDescriptionDialog({card:snapshot.card,state:{character_styles:{auto:'По описанию'}},E:String,I:()=>'',draft:{mode:'change',text:'Мой новый запрос'}});assert.match(html,/Мой новый запрос/);assert.match(html,/Продолжить/);assert.doesNotMatch(html,/Основной образ готов/);
 for(let n=0;n<3;n++)assert.equal(characterConceptChanged(c,snapshot.signature,true),false);
 const newer={...c,concept:{key:'new-key',state:'normalizing',job_id:'new-job'}};assert.equal(characterConceptChanged(newer,snapshot.signature,false),true);assert.equal(characterConceptChanged(c,snapshot.signature,false),false);
});
