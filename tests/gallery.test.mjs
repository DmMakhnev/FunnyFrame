import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workItems,workGallery} from '../public/work-gallery.js';
import {libraryView} from '../public/library-view.js';
import {materialFacts} from '../public/material-info.js';
const E=s=>String(s??'').replaceAll('<','&lt;'),I=()=>'';
const asset=(id,created,extra={})=>({id,created,title:id,url:'/media/'+id,mime:'image/png',kind:'illustration',user_id:'u',storage_status:'saved',...extra});
test('work chronology mixes packets and single results; rename and review dates cannot reorder completed results',()=>{
 const state={assets:[asset('older','2026-01-02'),asset('newer','2026-01-03'),asset('src','2026-01-01')],stories:[{id:'one',title:'Renamed',created:'2026-01-01',updated:'2027-01-01'},{id:'draft',title:'Draft',created:'2026-01-04'},{id:'running',title:'Running',created:'2026-01-01'},{id:'member',title:'Member'}],links:[],jobs:[{story_id:'one',asset_id:'older',state:'completed'},{story_id:'running',state:'processing',created:'2026-01-01'}],workflows:[{id:'w',story_id:'member',state:'completed',updated:'2027-01-01',context:{batch_id:'b'},steps:[{operation:'restore',output_id:'newer'}]}],photo_batches:[{id:'b',title:'Packet',created:'2026-01-01',updated:'2027-01-01',started:true,items:[{source_id:'src',workflow_id:'w'}]}]};
 assert.deepEqual(workItems(state).map(w=>w.id),['story:running','batch:b','story:one','story:draft']);
 const html=workGallery(state.stories,{state,E,I});assert.doesNotMatch(html,/Готово|media-tile-count|media-mosaic/);assert.match(html,/Черновик/);assert.doesNotMatch(html,/<video/);
});
test('legacy and card characters share tiles, selection preserves previews and does not expose per-tile actions',()=>{
 const state={user:{id:'u'},assets:[asset('a','2026-01-01',{kind:'character'}),asset('b','2026-01-02',{kind:'character'}),asset('angle','2026-01-03',{kind:'character'})],characters:[{id:'c',title:'Modern',approved_id:'b',sources:[],renders:[{asset_id:'angle'}]}],links:[],stories:[]};
 const cleanup={selected:new Set(),active:true};const html=libraryView({state,type:'character',scope:'saved',story:'',search:'',selected:'b',cleanup,E,I,storyCards:()=>''});
 assert.equal((html.match(/class="media-tile /g)||[]).length,3);assert.deepEqual(cleanup.visible,['b','a']);assert.match(html,/Новый персонаж/);assert.ok(html.slice(html.indexOf('class="media-gallery')).indexOf('Новый персонаж')<html.slice(html.indexOf('class="media-gallery')).indexOf('data-asset="b"'));assert.match(html,/Открыть персонажа/);assert.doesNotMatch(html,/asset-tools|cleanup-choice|data-asset="angle"/);assert.match(html,/data-library-delete-choice/);
});
test('metadata keeps pixels, resolution and file bytes distinct; actual video duration takes priority',()=>{
 const facts=materialFacts({width:2400,height:1792,file_size:4500000,mime:'image/jpeg',generation:{ratio:'4:3',image_size:'2K',style:'Фотореализм'}});assert.match(facts,/2400 × 1792 px/);assert.match(facts,/2K/);assert.match(facts,/МБ/);assert.match(facts,/Фотореализм/);
 assert.match(materialFacts({duration:5.2,generation:{duration:5},has_audio:false}),/5.2 с · Без звука/);
});
test('completed results outside recent job window use their recorded result rather than becoming empty drafts',()=>{
 const a=asset('old','2025-01-01'),state={stories:[{id:'s',title:'Old result',result_id:'old',created:'2024-01-01'}],assets:[a],links:[{story_id:'s',asset_id:'old'}],jobs:[],workflows:[]};const [w]=workItems(state);assert.equal(w.draft,false);assert.equal(w.cover.id,'old');assert.equal(w.time,'2025-01-01');
});
