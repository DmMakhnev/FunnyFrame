import {test} from 'node:test';
import assert from 'node:assert/strict';
import {batchRibbon,batchLaunchItems,batchReadyReviews} from '../public/photo-batch.js';
import {photoPreview,photoRequest} from '../public/photo-workspace.js';
import {storageIcons} from '../public/material-storage.js';
const E=x=>String(x??''),I=name=>`<svg data-icon="${name}"></svg>`;
const source={id:'a',title:'Фото',url:'/media/a',mime:'image/png',storage_status:'trash',user_id:'u'},result={...source,id:'b',url:'/media/b',title:'Результат',storage_status:'saved'};
const flow={id:'w',source_id:'a',state:'completed',revision:1,context:{entry:'photo'},steps:[{operation:'image_edit',output_id:'b',title:'Восстановление'}]};
const item={id:'i',source_id:'a',actions:['restore'],workflow_id:'w',settings:{}},draft={batch_id:'set',batch_item_id:'i'},state={assets:[source,result],workflows:[flow],photo_batches:[{id:'set',items:[item]}]};
test('one photo has one combined strip; multiple photos separate input selection from current results',()=>{
 const one=batchRibbon({state,draft,selected:new Set(),E,I});assert.match(one,/photo-ribbon-inline/);assert.match(one,/data-process-preview="a"/);assert.match(one,/data-process-preview="b"/);assert.doesNotMatch(one,/batch-review|batch-run|batch-panel/);
 const many={...state,photo_batches:[{id:'set',items:[item,{...item,id:'i2',source_id:'other',workflow_id:null}]}]};const html=batchRibbon({state:many,draft,selected:new Set(),E,I});
 assert.match(html,/data-batch-item="i"/);assert.match(html,/data-process-preview="b"/);assert.doesNotMatch(html,/data-process-preview="a"/);assert.match(html,/data-batch-remove="i"/);assert.doesNotMatch(html,/data-batch-select=/);
 const selectable=batchRibbon({state:many,draft:{...draft,batch_selecting:true},selected:new Set(['i2']),E,I});assert.match(selectable,/data-batch-select="i2"/);assert.match(selectable,/data-batch-select="i"/);
});
test('preview toolbar can save or favorite but never accidentally sends an item to trash',()=>{
 const html=photoPreview({source,display:result,draft:{},E,I});assert.match(html,/data-icon="expand"/);assert.match(html,/data-icon="save"/);assert.match(html,/data-icon="star"/);assert.match(html,/data-action="process-photo-compare"/);assert.doesNotMatch(html,/storage-controls|data-storage-status="trash"/);
 const favorite=storageIcons({...result,storage_status:'favorite'},E,I);assert.match(favorite,/photo-save-icon[^]*?data-storage-status="favorite"/);assert.match(favorite,/photo-favorite-icon[^]*?data-storage-status="saved"/);
});
test('preview selection cannot silently broaden paid launch scope; only explicit bulk mode uses checked photos',()=>{
 const batch={items:[{id:'1'},{id:'2'},{id:'3',workflow_id:'already-running'}]},selected=new Set(['1','2','3']);
 assert.deepEqual(batchLaunchItems(batch,{batch_item_id:'2'},selected).map(i=>i.id),['2']);assert.deepEqual(batchLaunchItems(batch,{batch_item_id:'2',batch_selecting:true},selected).map(i=>i.id),['1','2']);assert.deepEqual(batchLaunchItems(batch,{batch_selecting:true},new Set()),[]);
 const html=photoRequest({draft:{batch_id:'set',batch_selecting:true,batch_selected_count:2,photo_actions:['restore'],description:''},source,state:{paid_enabled:true,assets:[]},E,I});assert.match(html,/Запустить выбранные · 2/);assert.doesNotMatch(html,/batch-apply|Применить к выбранным/);assert.ok(html.indexOf('data-photo-preset=')<html.indexOf('data-photo-action='));assert.doesNotMatch(html,/batch-review|photo-quick-buttons/);
});

test('whole packet is explicit, add is separate and locked; grouped approval includes only selected ready snapshots',()=>{
 const many={...state,workflows:[{...flow,state:'step_review',revision:4,steps:[{id:'step',state:'review',operation:'image_edit',output_id:'b'}]}],photo_batches:[{id:'set',started:'now',items:[item,{...item,id:'i2',workflow_id:null}]}]},group={batch_id:'set',batch_group:true,batch_scope:'all'};
 const html=batchRibbon({state:many,draft:group,selected:new Set(['i','i2']),E,I});assert.ok(html.indexOf('data-action="process-choose"')<html.indexOf('data-action="batch-all"'));assert.ok(html.indexOf('data-action="batch-all"')<html.indexOf('data-batch-item="i"'));assert.match(html,/aria-label="Добавить фотографии" disabled/);assert.match(html,/Весь пакет/);
 assert.deepEqual(batchReadyReviews(many,group,'step'),[{item_id:'i',workflow_id:'w',revision:4,step_id:'step',kind:'step'}]);assert.deepEqual(batchReadyReviews(many,{...group,batch_scope:'selected',batch_scope_ids:['i2']},'step'),[]);
});
