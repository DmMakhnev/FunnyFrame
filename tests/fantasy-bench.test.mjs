import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../lib/store.mjs';
import {prepareBench,executeBench,benchReport,validateResult} from '../scripts/fantasy-bench.mjs';
import {directorInput,controlledPlannerInput} from '../lib/creative-input.mjs';
import {DEFAULT_PROMPTS} from '../lib/operations.mjs';

const brief={schema_version:1,title:'Птица рядом',intent:'Один посетитель',anchors:['Парашютисты'],transformation:'Птица летит рядом',development:['Появилась','Улетела'],ending:'Полёт продолжается',constraints:[]};
function fixture(){
  const root=mkdtempSync(join(tmpdir(),'fantasy-bench-')),s=new Store(join(root,'data'));
  s.run("INSERT INTO connections(id,name,provider,model,base_url,protocol,secret,capabilities) VALUES('bench','Тест','RouterAI','test-model','https://example.invalid','routerai',?,'[\"text\",\"vision\"]')",s.encrypt('private-test-key'));
  s.run("UPDATE assignments SET connection_id='bench' WHERE operation IN ('direct_fantasy','plan')");
  s.run("INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,created) VALUES('source',NULL,'illustration','Тест','g','test.png','image/png','2026-11-23')");
  writeFileSync(join(root,'data/media/test.png'),Buffer.from('test-image'));
  const before=s.one('SELECT system_prompt FROM assignments WHERE operation=?','direct_fantasy').system_prompt;s.close();
  const config={data_dir:'data',user_id:null,operation:'direct_fantasy',models:[{connection_id:'bench',name:'Тест'}],cases:[{source_id:'source',name:'Сцена',controls:{freedom:33,connection:100,humor:0,grotesque:0},animate:false}]};
  const snapshot=join(root,'series.json');
  return {root,config,snapshot,before,cleanup:()=>rmSync(root,{recursive:true,force:true})};
}
function ready(f){const snap=prepareBench(f.config,{base:f.root});writeFileSync(f.snapshot,JSON.stringify(snap));return snap;}
test('bench snapshots live prompt read-only, excludes credentials and freezes source hash',()=>{
  const f=fixture();try{const snap=ready(f);assert.equal(snap.runs[0].system_prompt,f.before);assert.equal(snap.runs[0].source.sha256.length,64);assert.doesNotMatch(JSON.stringify(snap),/private-test-key|"secret"/);
  const s=new Store(join(f.root,'data'));assert.equal(s.one('SELECT system_prompt FROM assignments WHERE operation=?','direct_fantasy').system_prompt,f.before);assert.equal(s.one('SELECT COUNT(*) n FROM jobs').n,0);s.close();
  }finally{f.cleanup();}
});
test('bench requires execution consent, validates options and never sends media requests',async()=>{
  const f=fixture();try{ready(f);let calls=0;
  await assert.rejects(executeBench(f.snapshot,{transport:()=>{calls++;}}),/execute/);assert.equal(calls,0);
  f.config.models[0].request_options={model:'video'};assert.throws(()=>prepareBench(f.config,{base:f.root}),/Неодобренные/);
  f.config.operation='video';assert.throws(()=>prepareBench(f.config,{base:f.root}),/Допустимы/);
  }finally{f.cleanup();}
});
test('bench records paid invalid answers once, accounts costs and observes request cap on resume',async()=>{
  const f=fixture();try{f.config.cases.push({...f.config.cases[0]});ready(f);let calls=0;
  const transport=async(url,req)=>{calls++;assert.match(url,/chat\/completions$/);const body=JSON.parse(req.body);assert.equal(body.model,'test-model');assert.equal(req.headers.Authorization,'Bearer private-test-key');return Response.json({choices:[{message:{content:calls===1?'broken':JSON.stringify(brief)}}],usage:{cost:0.2}});};
  const settings={execute:true,budget:1,reserve:0.5,maxRequests:1,transport};
  assert.equal((await executeBench(f.snapshot,settings)).requests,1);
  assert.equal((await executeBench(f.snapshot,settings)).requests,1);
  assert.equal((await executeBench(f.snapshot,settings)).requests,0);assert.equal(calls,2);
  const report=benchReport(f.snapshot);assert.equal(report.groups['Тест / Сцена'].valid,1);assert.equal(report.groups['Тест / Сцена'].cost,0.4);
  const s=new Store(join(f.root,'data'));assert.equal(s.one('SELECT COUNT(*) n FROM jobs').n,0);s.close();
  }finally{f.cleanup();}
});
test('unknown cost or interrupted submission blocks bench retry, not live application',async()=>{
  const f=fixture();try{ready(f);let calls=0;const settings={execute:true,budget:1,reserve:0.5,maxRequests:1,transport:async()=>{calls++;throw Error('private-test-key');}};
  assert.equal((await executeBench(f.snapshot,settings)).unreconciled,true);
  await assert.rejects(executeBench(f.snapshot,settings),/несверенный/);assert.equal(calls,1);assert.doesNotMatch(readFileSync(f.snapshot+'.results.json','utf8'),/private-test-key/);
  }finally{f.cleanup();}
});
test('DNS failure is recorded as not sent with no invented provider charge',async()=>{
  const f=fixture();try{ready(f);const response=await executeBench(f.snapshot,{execute:true,budget:1,reserve:0.5,maxRequests:1,transport:async()=>{throw Object.assign(new TypeError('fetch failed'),{cause:{code:'ENOTFOUND'}});}});
    assert.equal(response.unreconciled,false);const row=JSON.parse(readFileSync(f.snapshot+'.results.json')).results[0];assert.equal(row.state,'not_sent');assert.equal(row.cost,0);assert.equal(row.network_code,'ENOTFOUND');
  }finally{f.cleanup();}
});
test('bench rejects changed image before sending and stops at provisional budget',async()=>{
  const f=fixture();try{ready(f);let calls=0;const settings={execute:true,budget:0.1,reserve:0.5,maxRequests:1,transport:()=>{calls++;}};
  assert.equal((await executeBench(f.snapshot,settings)).requests,0);
  writeFileSync(join(f.root,'data/media/test.png'),'changed');await assert.rejects(executeBench(f.snapshot,{...settings,budget:1}),/Исходник изменился/);assert.equal(calls,0);
  }finally{f.cleanup();}
});
test('selected brief reaches planner unchanged, and director uses current scope/history rules',()=>{
  const experiment={controls:{freedom:33,connection:100,humor:0,grotesque:0},animate:true,metaphors_enabled:false};
  const d=directorInput({request:'Идея',experiment,durations:[5],previousIdeas:[{title:'Не повторять'}]});assert.equal(d.selected_scope_rule,DEFAULT_PROMPTS.creative_scope_rules['33']);assert.equal(d.history_enabled,false);assert.deepEqual(d.previous_ideas,[]);assert.equal(d.techniques.categories.metaphors,undefined);
  const p=controlledPlannerInput({request:'Идея',experiment,brief,catalog:[{operation:'video'}],revisionContext:{experiment}});assert.equal(p.creative_brief,brief);assert.equal(p.selected_scope_rule,d.selected_scope_rule);assert.deepEqual(p.available_operations,[{operation:'video'}]);
});
test('a selected brief is sent through the real planner envelope, without executing its image step',async()=>{
  const f=fixture();try{
    writeFileSync(join(f.root,'brief.json'),JSON.stringify(brief));f.config.operation='plan';f.config.cases[0].brief_file='brief.json';ready(f);
    let calls=0;const summary=await executeBench(f.snapshot,{execute:true,budget:1,reserve:0.5,maxRequests:1,transport:async(url,req)=>{
      calls++;assert.match(url,/chat\/completions$/);const body=JSON.parse(req.body),text=body.messages[1].content[0].text,first=text.slice(0,text.indexOf('\n\n'));
      assert.deepEqual(JSON.parse(first).creative_brief,brief);
      return Response.json({usage:{cost:0.1},choices:[{message:{content:JSON.stringify({summary:'Одна картинка',steps:[{operation:'image_edit',title:'Итог',instruction:'Одна птица рядом'}]})}}]});
    }});assert.equal(calls,1);assert.equal(summary.total_confirmed_cost,0.1);assert.equal(readFileSync(f.snapshot+'.results.json','utf8').includes('"state": "completed"'),true);
  }finally{f.cleanup();}
});

test('bench shares source canonicalization but still rejects foreign IDs and invalid role shapes',()=>{
 const run={operation:'plan',source:{id:'main'},experiment:{animate:true},durations:[5]},p={summary:'План',material_roles:[{id:'main',role:'setting'}],steps:[{operation:'video',title:'Анимация',instruction:'Одна сцена',material_ids:['main'],duration:5}]};
 const result=validateResult(run,JSON.stringify(p));assert.deepEqual(result.steps[0].material_ids,[]);assert.deepEqual(result.material_roles,[]);
 assert.throws(()=>validateResult(run,JSON.stringify({...p,steps:[{...p.steps[0],material_ids:['main','foreign']}]})),/Посторонние материалы/);
 for(const material_roles of [[{id:'main',role:'unknown'}],{id:'main',role:'setting'}])assert.throws(()=>validateResult(run,JSON.stringify({...p,material_roles})),/роли материалов/);
});

test('research analysis validator records its own schema without submitting media or changing default validation',async()=>{
 const f=fixture();try{ready(f);let calls=0;
 const result=await executeBench(f.snapshot,{execute:true,budget:1,reserve:0.5,maxRequests:1,transport:async()=>Response.json({usage:{cost:0.1},choices:[{message:{content:'{"facts":["видимое"]}'}}]}),validate:(run,text)=>{calls++;assert.equal(run.operation,'direct_fantasy');return JSON.parse(text);}});
 assert.equal(calls,1);assert.equal(result.total_confirmed_cost,0.1);assert.deepEqual(JSON.parse(readFileSync(f.snapshot+'.results.json')).results[0].parsed,{facts:['видимое']});
 assert.throws(()=>validateResult({operation:'direct_fantasy',durations:[]},'{"facts":[]}'));
 }finally{f.cleanup();}
});
