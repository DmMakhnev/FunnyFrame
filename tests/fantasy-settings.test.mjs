import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {priceHint} from '../lib/price-hints.mjs';
import {controlLevel,controlValue,controlLabel,durationHint,durationTrack,fantasySelection,estimateFantasy} from '../public/fantasy-settings.js';
import {fantasyPanel} from '../public/fantasy-panel.js';

const state={paid_enabled:true,quotes:{
 direct_fantasy:{ready:true,estimate:1000,price_hint:{amount:200,basis:'recent'}},
 plan:{ready:true,estimate:1000,price_hint:{amount:100,basis:'recent'}},
 image_edit:{ready:true,estimate:20000,price_hint:{amount:4000,basis:'recent'}},
 video:{ready:true,estimate:100000,price_hint:{per_second:2500,basis:'recent'},policy:{allowed:{durations:[5,10,20]},defaults:{durations:10}}}
}};
test('fantasy estimate follows valid duration and output, without inventing a tariff for artistic strength',()=>{
 assert.deepEqual(fantasySelection({},state),{animate:true,durations:[5,10,20],seconds:10});
 assert.equal(estimateFantasy({},state).amount,25300);
 assert.equal(estimateFantasy({fantasy_duration:20},state).amount,50300);
 assert.equal(estimateFantasy({fantasy_animate:false,fantasy_duration:20},state).amount,4300);
 assert.equal(estimateFantasy({fantasy_controls:{freedom:0,humor:100}},state).amount,25300);
 assert.equal(fantasySelection({fantasy_duration:99},state).seconds,5);
 assert.equal(estimateFantasy({}, {quotes:{...state.quotes,video:null}}),null);
 assert.equal(controlLevel(100),3);assert.equal(controlLevel(0),0);assert.equal(controlLevel(75),2);
 const html=fantasyPanel({source:{id:'a',title:'Пример',url:'/media/a'},draft:{fantasy_engine:'new'},state,E:String,I:()=>''});
 assert.match(html,/max="3" step="1"/);assert.match(html,/aria-describedby="fantasy-humor-hint"/);assert.match(html,/Длина видео/);assert.ok(html.indexOf('data-fantasy-cost')<html.indexOf('data-action="process-fantasy-plan"'));assert.doesNotMatch(html,/max="100"/);
});
test('price hints only use confirmed successes of this user, model and output settings',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE jobs(user_id TEXT,operation TEXT,state TEXT,cost_state TEXT,cost INTEGER,connection TEXT,payload TEXT,created TEXT)');
 const insert=(cost,seconds,extra={})=>db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)').run(extra.uid||'me','video',extra.state||'completed',extra.cost_state||'confirmed',cost,JSON.stringify({id:'c',model:extra.model||'model'}),JSON.stringify({duration:seconds,resolution:extra.resolution||'1080p'}),'2026-11-22');
 insert(10000,5);insert(30000,10);insert(999000,5,{uid:'other'});insert(999000,5,{model:'old'});insert(999000,5,{state:'failed'});insert(999000,5,{cost_state:'reserved'});insert(999000,5,{resolution:'480p'});
 const store={all:(sql,...args)=>db.prepare(sql).all(...args)},q={connection_id:'c',model:'model',estimate:100000},policy={allowed:{durations:[5,10]},defaults:{durations:10,resolutions:'1080p'}};
 assert.deepEqual(priceHint(store,'me','video',q,policy),{per_second:2500,basis:'recent',samples:2});
 assert.deepEqual(priceHint(store,'new-user','video',q,policy),{per_second:10000,basis:'admin',samples:0});db.close();
});


test('semantic positions map to stable wire values and long durations warn without blocking',()=>{
 assert.equal(controlValue('freedom',1),33);assert.equal(controlLabel('freedom',33),'Маленькая странность');
 assert.equal(controlValue('humor',1),50);assert.equal(controlLabel('humor',0),'Нет');
 assert.match(durationHint(true,20),/стоимость обычно выше/);assert.match(durationHint(true,10),/5–10/);assert.doesNotMatch(durationHint(false,20),/дороже/);
 assert.match(durationTrack([5,10,20]),/75%/);
 const html=fantasyPanel({source:{id:'a',title:'Пример',url:'/media/a'},draft:{fantasy_engine:'new',fantasy_duration:20},state,E:String,I:()=>''});
 assert.match(html,/long-duration/);assert.match(html,/50,3/);assert.doesNotMatch(html,/data-action="process-fantasy-plan" disabled/);
});
