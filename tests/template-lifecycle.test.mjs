import {test} from 'node:test';
import assert from 'node:assert/strict';
import {templateSignature,templateChanged,hasTemplateDraft} from '../public/template-lifecycle.js';
import {templateForm} from '../public/template-workspace.js';
import {templateOverview} from '../public/template-overview.js';
import {intentionHome} from '../public/intention-home.js';
const E=v=>String(v??''),I=()=>'';
test('opening an image as template is clean until editable values or materials actually change',()=>{
 const t={title:'Photo',type:'image',sample_id:'a',ratio:'4:3',duration:5,actions:[]},baseline=templateSignature(t);assert.equal(templateChanged({...t,unsaved:true,preview_role:'sample'},baseline),false);assert.equal(templateChanged({...t,title:'Different'},baseline),true);assert.equal(templateChanged({...t,sample_id:'b'},baseline),true);assert.equal(templateChanged({...t,duration:'5'},baseline),false);assert.equal(hasTemplateDraft({...t,tested:false},{...t,tested:true,version:2}),false);
});
test('template editor has two save actions and optional preview; saved templates open without editable fields',()=>{
 const t={title:'Template',id:'t',type:'image',prompt:'New draft',actions:[],live:{id:'t',title:'Published',type:'image',prompt:'Published prompt',sample_mime:'image/jpeg'}};
 const editor=templateForm(t,[],E,I,{});assert.match(editor,/Сохранить шаблон/);assert.match(editor,/Сохранить черновик/);assert.match(editor,/Предпросмотр/);assert.match(editor,/Отмена/);assert.doesNotMatch(editor,/template-tested|data-template-publish|data-template-unpublish|Проверить сохранённый/);
 const view=templateOverview(t,[],E,I);assert.match(view,/Published prompt/);assert.doesNotMatch(view,/New draft|template-form|name="title"/);assert.match(view,/template-begin-edit/);assert.match(view,/readonly/);
 assert.doesNotMatch(intentionHome({E,I}),/data-idea=|Идеи для картинки|Стартовые кадры/);
});
