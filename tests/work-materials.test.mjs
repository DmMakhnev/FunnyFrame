import {test} from 'node:test';
import assert from 'node:assert/strict';
import {storyMaterials,workMaterialsView} from '../public/work-materials.js';
import {libraryAssets} from '../public/character-library.js';

const assets=[{id:'frame',technical_kind:'animation_frame',created:'2'}, {id:'result',created:'3',mime:'image/png',url:'/result',title:'Result'}, {id:'source',created:'1',mime:'image/png',url:'/source',title:'Source'}];
test('technical animation frames remain available separately without cluttering work or library',()=>{
 const state={assets,links:assets.map(a=>({story_id:'work',asset_id:a.id}))};
 assert.deepEqual(storyMaterials(state,'work').map(a=>a.id),['source','result']);
 assert.deepEqual(storyMaterials(state,'work',{technical:true}).map(a=>a.id),['frame']);
 assert.deepEqual(libraryAssets(assets).map(a=>a.id),['result','source']);
 assert.equal(state.assets.length,3);
});
test('work preview downloads selected material and comparison and selection have their own actions',()=>{
 const html=workMaterialsView({assets:assets.slice(1).reverse(),selected:'source',E:s=>s,I:()=>''});
 assert.match(html,/href="\/source\?download=1"/);
 assert.match(html,/data-work-preview="source" aria-pressed="true"/);
 assert.doesNotMatch(html,/data-process-preview|process-photo-compare/);
});

test('a packet opens on its mosaic with the shared ZIP tools, ahead of all individual files in the ribbon',()=>{
 const materials=assets.slice(1).reverse(),batch={id:'packet',items:[{id:'one',source_id:'source',actions:[]},{id:'two',source_id:'result',actions:[]}]},state={assets:materials,workflows:[],photo_batches:[batch]};
 const options={assets:materials,batch,covers:materials,state,E:String,I:()=>''};
 const overview=workMaterialsView(options);
 assert.match(overview,/Обзор пакета/);assert.match(overview,/data-batch-export="packet"/);assert.match(overview,/\/api\/photo-batches\/packet\/download/);
 assert.match(overview,/data-work-preview="batch:packet" aria-pressed="true"/);
 assert.ok(overview.indexOf('data-work-preview="batch:packet"')<overview.indexOf('data-work-preview="source"'));
 assert.match(overview,/work-batch-mosaic/);assert.doesNotMatch(overview,/process-choose|data-process-preview|href="\/result\?download/);
 const individual=workMaterialsView({...options,selected:'result'});
 assert.match(individual,/href="\/result\?download=1"/);assert.doesNotMatch(individual,/data-batch-export/);
 assert.match(individual,/data-work-preview="batch:packet" aria-pressed="false"/);
 assert.match(individual,/data-work-preview="result" aria-pressed="true"/);
 const returned=workMaterialsView({...options,selected:'batch:packet'});assert.match(returned,/data-batch-export="packet"/);
});

test('packets without surviving media retain their overview and file info without an unrelated upload action',()=>{
 const batch={id:'empty',items:[{id:'one',source_id:'removed',actions:[]}]},state={assets:[],photo_batches:[batch],workflows:[]};
 const html=workMaterialsView({assets:[],batch,covers:[],state,E:String,I:()=>''});
 assert.match(html,/data-batch-export="empty"/);assert.match(html,/data-work-preview="batch:empty"/);assert.doesNotMatch(html,/process-choose|Добавьте картинку/);
});

test('each batch result compares with its own source through continued workflows, never with another photo',()=>{
 const media=['a','b','a1','b1','b2'].map(id=>({id,url:'/media/'+id,mime:'image/png',title:id}));
 const batch={id:'packet',items:[{source_id:'a',workflow_id:'wa'},{source_id:'b',workflow_id:'wb'}]};
 const workflows=[{id:'wa',source_id:'a',steps:[{output_id:'a1'}]},{id:'wb',source_id:'b',steps:[{output_id:'b1'}]},{id:'wb2',parent_id:'wb',source_id:'b1',steps:[{output_id:'b2'}]}];
 const options={assets:media,batch,state:{assets:media,workflows},compare:true,E:String,I:()=>''};
 for(const selected of ['b1','b2']){const html=workMaterialsView({...options,selected});const panel=html.slice(0,html.indexOf('class="photo-view-tools"'));assert.match(panel,/class="comparison-before" src="\/media\/b"/);assert.match(panel,new RegExp('class="comparison-after" src="/media/'+selected+'"'));assert.doesNotMatch(panel,/src="\/media\/a"/);assert.equal((panel.match(/<img /g)||[]).length,2);}
 const source=workMaterialsView({...options,selected:'b'});assert.doesNotMatch(source,/photo-comparison/);
 const missing=workMaterialsView({...options,state:{assets:media,workflows:[]},selected:'b2'});assert.doesNotMatch(missing,/photo-comparison/);
});
