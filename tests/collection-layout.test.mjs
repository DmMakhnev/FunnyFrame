import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectionLayout,collectionPreferences,rememberCollections,restoreCollections} from '../public/collection-layout.js';
import {gallery} from '../public/gallery.js';

test('one collection layout separates preview, controls and scrolling materials in both view modes',()=>{
 for(const mode of ['tiles','list']){
  const html=collectionLayout({key:'library:favorite',preview:'<div>PREVIEW</div>',controls:'<div>FILTERS</div>',materials:'<div>FILES</div>',mode,collapsed:true});
  assert.match(html,new RegExp('data-view="'+mode+'"'));assert.match(html,/data-preview-collapsed="true"/);assert.match(html,/data-collection-scroll="library:favorite"/);
  assert.ok(html.indexOf('PREVIEW')<html.indexOf('collection-browser'));assert.ok(html.indexOf('FILTERS')<html.indexOf('data-collection-scroll'));assert.ok(html.indexOf('FILES')>html.indexOf('data-collection-scroll'));
 }
 assert.match(collectionLayout({key:'empty'}),/Выберите материал/);
 assert.deepEqual(collectionPreferences({getItem:()=>'{"mode":"list","collapsed":true}'}),{mode:'list',collapsed:true});
 assert.deepEqual(collectionPreferences({getItem:()=>{throw Error('disabled');}}),{mode:'tiles',collapsed:false});
});
test('material scrolling is retained independently across collections and re-renders without changing the selected material',()=>{
 const first={dataset:{collectionScroll:'favorites'},scrollTop:910},second={dataset:{collectionScroll:'works'},scrollTop:75},positions=new Map();
 rememberCollections({querySelectorAll:()=>[first,second]},positions);
 const replacement={dataset:{collectionScroll:'favorites'},scrollTop:0},untouched={dataset:{collectionScroll:'trash'},scrollTop:15};
 restoreCollections({querySelectorAll:()=>[replacement,untouched]},positions);assert.equal(replacement.scrollTop,910);assert.equal(untouched.scrollTop,15);
 const html=gallery([{id:'image',title:'Фото',cover:{url:'/media/a',mime:'image/png',file_size:2048},action:'data-asset',selected:true,selectable:true,checked:true}],String);
 assert.match(html,/media-tile-meta">Изображение · 2 КБ/);assert.match(html,/is-selected/);assert.match(html,/cleanup-selected/);assert.match(html,/data-library-delete-choice/);
});


test('view switches expose accessible icon buttons and share the search action row',()=>{
 const html=collectionLayout({key:'library',actions:'<input type="search">',status:'METER',previewActions:'CHOOSE'});
 assert.match(html,/aria-label="Плитки"/);assert.match(html,/aria-label="Список"/);assert.doesNotMatch(html,/▦ Плитки|☷ Список/);assert.ok(html.indexOf('CHOOSE')<html.indexOf('collection-browser'));assert.ok(html.indexOf('METER')<html.indexOf('data-collection-scroll'));
});
