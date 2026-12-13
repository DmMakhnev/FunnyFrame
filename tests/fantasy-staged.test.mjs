import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseSceneAnalysis,eligibleOptions,drawEvent,stagedWriterInput} from '../scripts/fantasy-staged.mjs';
const catalog=JSON.parse(readFileSync(new URL('../experiments/fantasy/2026-11-23/staged-catalog.json',import.meta.url)));
const entity=(id,kind,prominence='secondary',confidence='high')=>({id,label:id,kind,region:'background',position:'left',prominence,properties:[],visible_actions:[],confidence,evidence:'Виден контур'});
const scene={schema_version:1,style:'photographic',environment:{description:'Комната',tags:['interior'],confidence:'high'},entities:[entity('e1','person','primary'),entity('e2','object'),entity('e3','plant'),entity('e4','object','detail','low')],hypotheses:[],free_zones:[{id:'z1',region:'background',position:'right',description:'Место справа',confidence:'high'}],uncertainties:[]};
const controls={freedom:33,connection:100,humor:0,grotesque:0};
test('scene analysis rejects duplicated IDs, invented references and unbounded fields',()=>{
 assert.deepEqual(parseSceneAnalysis(null,JSON.stringify(scene)),scene);
 for(const v of [{...scene,entities:[scene.entities[0],scene.entities[0]]},{...scene,hypotheses:[{label:'Свадьба',confidence:'low',evidence_entity_ids:['e99']}]},{...scene,extra:'plot'}])assert.throws(()=>parseSceneAnalysis(null,JSON.stringify(v)));
});
test('small selection excludes primary actors and uncertain objects; hypotheses do not create carriers',()=>{
 const options=eligibleOptions(scene,controls,catalog);assert.equal(options.find(x=>x.family==='interaction'),undefined);
 assert.deepEqual(options.find(x=>x.family==='autonomy').carriers.map(x=>x.id),['e2']);
 assert.ok(!options.flatMap(x=>x.carriers).some(x=>x.id==='e1'||x.id==='e4'));
 const other={...scene,hypotheses:[{label:'Есть собака',confidence:'high',evidence_entity_ids:['e1']}]};assert.deepEqual(eligibleOptions(other,controls,catalog),options);
});
test('shuffle bag avoids repeated families while alternatives exist, and records exhaustion',()=>{
 const options=eligibleOptions(scene,controls,catalog),a=drawEvent(options,[],()=>0),b=drawEvent(options,a.used_families,()=>0);assert.notEqual(a.selected_event.family,b.selected_event.family);
 const c=drawEvent(options,options.map(x=>x.family),()=>0);assert.equal(c.audit.bag_reset,true);assert.equal(c.used_families.length,1);
 assert.throws(()=>drawEvent([],[]),/Нет совместимого/);
});
test('natural level offers no impossible event; strong level can assign object autonomy without replacing the world',()=>{
 assert.deepEqual(eligibleOptions(scene,{...controls,freedom:0},catalog),[]);
 const input=stagedWriterInput({analysis:scene,controls:{...controls,freedom:100},catalog});
 assert.match(input.scope_rule,/Полная замена мира.*не обязательны/);
 assert.equal(input.eligible_options.find(x=>x.family==='autonomy').value_id,'autonomy_lead');
});
