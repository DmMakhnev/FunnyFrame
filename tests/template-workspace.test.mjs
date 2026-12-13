import {sampleProperties} from '../public/template-preview.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {templateAdmin,templatePage,templateForm,templatePickerView,templateAsset,templateSelectionAction} from '../public/template-workspace.js';
const E=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const I=()=>'<svg></svg>';
const assets=Array.from({length:26},(_,i)=>({id:'asset'+i,title:'Фото '+i,mime:i%2?'video/mp4':'image/jpeg',url:'/media/asset'+i}));
const templates=Array.from({length:23},(_,i)=>({id:'template'+i,title:'Идея '+i,type:'image',sample:{source_id:'source'+i,mime:'image/jpeg'}}));

test('a still selected for a video template starts generation; finished videos and other material roles open the editor',()=>{
 assert.equal(templateSelectionAction('video','sample',assets[0]),'generate-video');
 assert.equal(templateSelectionAction('video','sample',assets[1]),'edit-template');
 assert.equal(templateSelectionAction('image','sample',assets[0]),'edit-template');
 assert.equal(templateSelectionAction('animation','background',assets[0]),'edit-template');
 assert.match(templatePickerView({type:'video',role:'sample',initial:true},assets,E),/готовое видео или картинку, которую хотите оживить/);
});

test('expanded template gallery uses bounded pages and includes the tail; collapsed sections remain strips',()=>{
 const first=templatePage(templates,0),last=templatePage(templates,99);assert.equal(first.rows.length,10);assert.equal(last.page,2);assert.equal(last.rows.length,3);assert.equal(last.rows.at(-1).id,'template22');assert.equal(templatePage([],4).page,0);
 const collapsed=templateAdmin(templates,E);assert.ok(collapsed.includes('template-strip'));assert.equal((collapsed.match(/data-template-edit=/g)||[]).length,23);
 const expanded=templateAdmin(templates,E,{section:'image',pages:{image:1}});assert.equal((expanded.match(/data-template-edit=/g)||[]).length,10);assert.ok(expanded.includes('data-template-edit="template10"'));assert.ok(!expanded.includes('data-template-edit="template0"'));assert.ok(expanded.indexOf('data-template-new="image"')<expanded.indexOf('data-template-edit="template10"'));
});

test('material picker is visual and paginated, excludes video from before/background roles',()=>{
 const html=templatePickerView({role:'background',page:0},assets,E);assert.equal((html.match(/data-template-select-asset=/g)||[]).length,10);assert.ok(!html.includes('<select'));assert.ok(!html.includes('data-template-select-asset="asset1"'));assert.ok(html.includes('data-template-generate="image"'));
 const last=templatePickerView({role:'before',page:1},assets,E);assert.equal((last.match(/data-template-select-asset=/g)||[]).length,3);assert.ok(last.includes('data-template-select-asset="asset24"'));
});

test('editor uses a retained template snapshot after source deletion, switches role-specific fields and keeps model settings',()=>{
 const t={id:'saved',title:'Пример',type:'composition',background:{source_id:'gone',mime:'image/jpeg',title:'Сохранённая основа'},sample_id:'asset0',resolution:'1080p',style:'Мой стиль'};
 assert.equal(templateAsset(t,'background',[]).url,'/api/templates/saved/background?version=draft');
 assert.equal(templateAsset({...t,background_id:'asset2'},'background',assets).url,'/media/asset2');
 const html=templateForm(t,assets,E,I,{character_styles:{auto:'Из описания',comic:'Комикс'},quotes:{image_edit:{policy:{allowed:{image_sizes:['1K','2K']}}}}});
 assert.ok(html.includes('data-template-pick="background"'));assert.ok(!html.includes('<select name="background_id"'));assert.ok(html.includes('Фото 0'));assert.ok(html.includes('Мой стиль'));assert.ok(html.includes('Комикс'));assert.ok(!html.includes('name="duration"'));assert.ok(!html.includes('name="actions"'));
 const operation=templateForm({...t,type:'operations'},assets,E,I);assert.ok(operation.includes('Название операции'));assert.ok(operation.includes('name="actions"'));assert.ok(!operation.includes('name="prompt"'));assert.ok(!operation.includes('name="participants"'));
});

test('sample properties distinguish original bytes and pixels from editable generation parameters',()=>{const html=sampleProperties({file_size:2097152,width:2048,height:1536,generation:{ratio:'4:3',image_size:'2K',style:'Аниме'}},E);assert.ok(html.includes('2048 × 1536 px'));assert.ok(html.includes('2 МБ'));assert.ok(html.includes('2K'));assert.ok(html.includes('Аниме'));assert.ok(sampleProperties({file_size:1024,generation:null},E).includes('Параметры генерации образца неизвестны'));});
