import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLibraryPicker,selectLibraryItem,libraryPickerView} from '../public/library-picker.js';
const assets=[{id:'hero',kind:'character',mime:'image/png',title:'Герой',url:'/media/hero'},{id:'place',kind:'setting',mime:'image/jpeg',title:'Дом',url:'/media/place'},{id:'image',kind:'illustration',mime:'image/png',title:'Иллюстрация',url:'/media/image'},{id:'clip',kind:'animation',mime:'video/mp4',title:'Ролик',url:'/media/clip'}];
const E=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');const view=p=>libraryPickerView(p,{E,I:()=>''});

test('a character is one selectable main view; sources, rejected attempts and angles stay inside its card',()=>{
 const extra=[{...assets[0],id:'source'},{...assets[0],id:'profile'},{...assets[0],id:'rejected'},{...assets[0],id:'old'}];
 const characters=[{id:'card',title:'Персонаж целиком',approved_id:'hero',primary_id:'source',sources:['source'],renders:[{asset_id:'hero'},{asset_id:'profile'},{asset_id:'rejected'},{asset_id:'old'}]}];
 const p=createLibraryPicker({assets:[...assets,...extra],characters});
 assert.deepEqual(p.assets.filter(a=>a.kind==='character').map(a=>a.id),['hero']);
 assert.equal(p.assets[0].title,'Персонаж целиком');assert.equal(p.assets[0].character_card_id,'card');
 assert.equal(selectLibraryItem(p,'profile',true),false);assert.equal(selectLibraryItem(p,'hero',true),true);
 p.filter='character';assert.equal((view(p).match(/data-library-choice/g)||[]).length,1);
 p.filter='';assert.doesNotMatch(view(p),/value="(?:source|profile|rejected|old)"/);
});
test('selection survives category changes and the toolbar counts hidden selections',()=>{
 const p=createLibraryPicker({assets,allowVideo:true,limit:5});selectLibraryItem(p,'hero',true);p.filter='setting';selectLibraryItem(p,'place',true);let html=view(p);assert.match(html,/Выбрано: 2 из 5/);assert.doesNotMatch(html,/value="hero"/);assert.match(html,/value="place" checked/);p.filter='animation';selectLibraryItem(p,'clip',true);assert.match(view(p),/Выбрано: 3 из 5/);p.filter='character';assert.match(view(p),/value="hero" checked/);assert.deepEqual([...p.selected],['hero','place','clip']);
});
test('single-image fields replace the choice and exclude animations',()=>{
 const p=createLibraryPicker({assets,allowVideo:false,selected:['clip'],limit:1});assert.equal(p.selected.size,0);assert.equal(selectLibraryItem(p,'clip',true),false);selectLibraryItem(p,'hero',true);selectLibraryItem(p,'image',true);assert.deepEqual([...p.selected],['image']);assert.doesNotMatch(view(p),/Анимации|<video/);
});
test('the library picker enforces its limit and protects materials already attached to a story',()=>{
 const p=createLibraryPicker({assets,allowVideo:true,limit:2,blocked:['place'],selected:['missing','place']});assert.equal(p.selected.size,0);assert.equal(selectLibraryItem(p,'place',true),false);selectLibraryItem(p,'hero',true);selectLibraryItem(p,'image',true);assert.equal(selectLibraryItem(p,'clip',true),false);assert.equal(p.selected.size,2);selectLibraryItem(p,'hero',false);assert.equal(selectLibraryItem(p,'clip',true),true);assert.match(view(p),/Уже в работе/);
});
test('selection actions stay with the preview outside the independently scrolling gallery',()=>{
 const p=createLibraryPicker({assets,allowVideo:true});p.preview='hero';const html=view(p);
 assert.ok(html.indexOf('data-library-toggle="hero"')<html.indexOf('collection-browser'));assert.ok(html.indexOf('data-library-count')<html.indexOf('collection-browser'));assert.ok(html.indexOf('data-action="library-picker-apply"')<html.indexOf('data-collection-scroll'));
 assert.match(html,/data-action="library-picker-apply" disabled/);assert.doesNotMatch(html,/library-picker-panel|data-collection-collapse/);assert.match(html,/data-library-filter=""/);
});


test('all picker cards use the shared gallery, small thumbnails and corner choices without per-card actions',()=>{
 const p=createLibraryPicker({assets,allowVideo:true});const html=view(p);
 assert.equal((html.match(/class="media-tile /g)||[]).length,4);
 assert.match(html,/media-tile-title/);assert.match(html,/media-tile-choice/);
 assert.match(html,/src="\/media\/clip\?view=thumb"/);
 assert.doesNotMatch(html,/class="(?:picker-item|library-choice)|<video|download=1/);
 p.preview='image';const preview=view(p);assert.match(preview,/photo-preview preview-overlay/);assert.match(preview,/Просмотр материала/);assert.match(preview,/download=1/);
});
test('large pickers page their thumbnails without losing hidden choices or the active preview',()=>{
 const many=Array.from({length:95},(_,i)=>({...assets[2],id:'image'+i}));
 const p=createLibraryPicker({assets:many,limit:Infinity});selectLibraryItem(p,'image0',true);p.page=2;p.preview='image0';
 const html=view(p);assert.equal((html.match(/data-library-choice/g)||[]).length,15);
 assert.match(html,/Выбрано: 1/);assert.match(html,/data-library-page="1"/);assert.match(html,/data-asset="image0"/);
});


test('search and list mode keep selected materials outside the visible result set',()=>{
 const p=createLibraryPicker({assets,allowVideo:true,mode:'list'});selectLibraryItem(p,'hero',true);p.search='ДОМ';let html=view(p);assert.match(html,/data-view="list"/);assert.match(html,/Выбрано: 1/);assert.match(html,/data-library-preview="place"/);assert.doesNotMatch(html,/data-library-preview="hero"/);p.preview='hero';selectLibraryItem(p,'hero',false);html=view(p);assert.match(html,/Выбрать этот материал/);assert.match(html,/Выбрано: 0/);
});
