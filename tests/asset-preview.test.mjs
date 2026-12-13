import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assetPreview} from '../public/asset-preview.js';
test('universal image and video previews cannot launch generation or mutate a material',()=>{
 for(const mime of ['image/png','video/mp4']){
 const html=assetPreview({mime,url:'/media/example',title:'Тест',ratio:'1:1',file_size:100},String);
 assert.doesNotMatch(html,/animate-asset|select-asset|delete-asset|rename-asset|regenerate-asset|data-rating/);
 assert.match(html,/viewer-fullscreen/);assert.ok(html.includes(mime.startsWith('image/')?'data-zoom':'controls'));
 }
});

test('expanded image preview has a single toolbar with zoom and no redundant fullscreen or fit action',()=>{
 const html=assetPreview({id:'image',mime:'image/png',url:'/media/image',title:'Тест',ratio:'1:1',file_size:100},String,{fullView:true});
 assert.equal((html.match(/role="toolbar"/g)||[]).length,1);assert.doesNotMatch(html,/viewer-fullscreen|data-zoom="fit"|Показать целиком/);
 const toolbar=html.slice(html.indexOf('class="photo-view-tools zoom-tools"'));
 for(const marker of ['data-zoom="out"','data-zoom="in"','material-download','photo-save-icon','photo-favorite-icon'])assert.ok(toolbar.includes(marker));
 assert.ok(html.indexOf('class="zoom-scroll"')<html.indexOf('class="photo-view-tools zoom-tools"'));
});

test('fullscreen image loads a lightweight preview first while downloading preserves the original',()=>{
 const html=assetPreview({id:'mobile',mime:'image/png',url:'/media/mobile',title:'Фото',ratio:'4:3',file_size:20000000},String,{fullView:true});
 assert.match(html,/<img[^>]*decoding="async"[^>]*src="\/media\/mobile\?view=preview"[^>]*data-original-src="\/media\/mobile"/);assert.match(html,/href="\/media\/mobile\?download=1"/);assert.doesNotMatch(html,/<img[^>]*\ssrc="\/media\/mobile"/);
});

test('fullscreen video defaults to light playback and offers original quality without changing download',()=>{
 const html=assetPreview({id:'clip',mime:'video/mp4',url:'/media/clip',title:'Clip'},String,{fullView:true});
 assert.match(html,/<video[^>]*src="\/media\/clip\?view=playback"/);assert.match(html,/data-video-quality/);assert.match(html,/value="stream"/);assert.match(html,/href="\/media\/clip\?download=1"/);
});
