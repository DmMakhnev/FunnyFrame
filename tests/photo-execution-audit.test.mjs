import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {Store} from '../lib/store.mjs';
import {photoQuickPlan,canonicalPhotoActions,photoExecutionHint} from '../public/photo-quick.js';
import {isPhotoProcess} from '../public/process-policy.js';
import {workMaterialsView} from '../public/work-materials.js';
import {assetPreview} from '../public/asset-preview.js';
const E=String,I=()=>'';
test('separate selections stay separate while an explicit preset combines only restoration and color',()=>{
 const tasks={restore:'RESTORE',enhance:'DETAILS',color:'COLOR',restore_color:'RESTORE-COLOR',animate:'ANIMATE'};
 const plan=photoQuickPlan(['restore','color','enhance','animate'],5,tasks);
 assert.equal(plan.steps.length,4);assert.deepEqual(plan.steps.map(s=>s.instruction),['RESTORE','DETAILS','COLOR','ANIMATE']);assert.deepEqual(plan.steps.map(s=>s.processing_profile),['restoration','restoration','colorization',undefined]);
 const preset=photoQuickPlan(['restore','color','animate'],5,tasks,'restore-color-animate');assert.equal(preset.steps.length,2);assert.equal(preset.steps[0].processing_profile,'combined');assert.equal(preset.steps[0].instruction,'RESTORE-COLOR');
 assert.throws(()=>photoQuickPlan(['restore'],5,tasks,'restore-color'),/Состав пресета/);
 assert.match(photoExecutionHint(['restore','color']),/отдельным запросом/);assert.match(photoExecutionHint(['restore','color'],'restore-color'),/одним запросом/);
 assert.deepEqual(canonicalPhotoActions(['restore','color','enhance']),['restore','enhance','color']);
});

test('explicit video and composition routes take precedence over a restored source ancestor without losing its history',()=>{
 const parent={id:'photo',context:{entry:'photo'}},video={id:'video',context:{entry:'video'},parent_id:'photo'},continuation={id:'next',context:{},parent_id:'photo'};
 assert.equal(isPhotoProcess({},video,[parent]),false);assert.equal(isPhotoProcess({},continuation,[parent]),true);assert.equal(isPhotoProcess({video_intent:true},parent),false);
 assert.equal(video.parent_id,'photo');
});
test('all work and full-screen previews put information in the toolbar without a separate characteristics row',()=>{
 const a={id:'a',mime:'image/jpeg',url:'/media/a',title:'Result',created:'2026',user_id:'u'};
 for(const html of [workMaterialsView({assets:[a],selected:'a',E,I}),assetPreview(a,E,{fullView:true})]){
  assert.match(html,/material-info-popover/);assert.ok(html.indexOf('material-info-popover')>html.indexOf('role="toolbar"'));assert.doesNotMatch(html,/>ⓘ Характеристики</);
 }
});
test('HD default migration is conditional, preserves explicit higher defaults and can be changed by the administrator afterwards',()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','video-default-test-'));let s=new Store(dir);
 try{
  s.run("UPDATE assignments SET parameters=? WHERE operation='video'",JSON.stringify({allowed:{resolutions:['480p','1080p','2K']},defaults:{resolutions:'480p'}}));s.run("DELETE FROM settings WHERE key='video-default-hd-v1'");s.close();s=new Store(dir);
  assert.equal(JSON.parse(s.one("SELECT parameters FROM assignments WHERE operation='video'").parameters).defaults.resolutions,'1080p');assert.ok(s.setting('video-default-before-hd-v1'));
  s.run("UPDATE assignments SET parameters=? WHERE operation='video'",JSON.stringify({allowed:{resolutions:['480p','1080p','2K']},defaults:{resolutions:'2K'}}));s.close();s=new Store(dir);assert.equal(JSON.parse(s.one("SELECT parameters FROM assignments WHERE operation='video'").parameters).defaults.resolutions,'2K');
 }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});
