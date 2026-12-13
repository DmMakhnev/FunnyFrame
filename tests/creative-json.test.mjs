import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeCreativeJson} from '../lib/creative-json.mjs';
import {parseCreativeBrief} from '../lib/creative-fantasy.mjs';
const brief={schema_version:1,title:'Локальное событие',scene_facts:['Один герой','Фон','Небольшой предмет'],mechanism:'behavior',intent:'Предмет шевелится',anchors:['Предмет'],transformation:'Одно движение',development:['Начало','Движение','Продолжение'],ending:'Сцена продолжается',constraints:['Сохранить фон'],technique_ids:['t_small_oddity']};
const corrupt=v=>JSON.stringify(v).replace('],"mechanism"',']},"mechanism"').replace('],"technique_ids"',']},"technique_ids"');
test('redundant root braces are removed without changing story fields, including quoted punctuation',()=>{
 const v={...brief,intent:'Строка с }]}, "scope": и экранированной кавычкой " внутри'};let repair;
 const decoded=decodeCreativeJson(corrupt(v));assert.equal(decoded.removed,2);assert.deepEqual(decoded.value,v);assert.deepEqual(parseCreativeBrief(corrupt(v),{onRepair:x=>{repair=x;}}),parseCreativeBrief(JSON.stringify(v)));assert.equal(repair.removed,2);assert.equal(decodeCreativeJson('```json\n'+JSON.stringify(v)+'\n```').removed,0);
});
test('recovery refuses incomplete, ambiguous or executable content and keeps semantic validation',()=>{
 for(const raw of [JSON.stringify(brief).slice(0,-1),'prefix '+corrupt(brief),corrupt(brief)+' {}',corrupt(brief).replace('"mechanism":"behavior"','"title":"Дубликат","mechanism":"behavior"')])assert.throws(()=>decodeCreativeJson(raw));
 assert.throws(()=>parseCreativeBrief(corrupt({...brief,steps:[]})),/формат/);assert.throws(()=>parseCreativeBrief(corrupt({...brief,material_roles:[{id:'foreign',role:'character'}]})),/недоступный материал/);assert.throws(()=>parseCreativeBrief(corrupt({...brief,technique_ids:['foreign']})),/неизвестный/);
});
