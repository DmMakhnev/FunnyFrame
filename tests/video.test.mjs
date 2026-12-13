import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {removeAudio} from '../lib/video.mjs';

test('silent export removes audio without changing video frames and cleans temporary files',async()=>{
  const root=resolve('work'),dir=mkdtempSync(join(root,'video-test-'));
  try{
    const source=join(dir,'source.mp4');
    const generated=spawnSync('ffmpeg',['-nostdin','-loglevel','error','-f','lavfi','-i','color=c=blue:s=64x64:r=12:d=1','-f','lavfi','-i','sine=frequency=400:duration=1','-c:v','libx264','-c:a','aac','-shortest',source],{windowsHide:true});assert.equal(generated.status,0);
    const output=await removeAudio(readFileSync(source),dir),target=join(dir,'result.mp4');writeFileSync(target,output);
    const inspect=file=>JSON.parse(spawnSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8',windowsHide:true}).stdout).streams;
    const before=inspect(source),after=inspect(target);assert.ok(before.some(s=>s.codec_type==='audio'));assert.equal(after.length,1);assert.equal(after[0].codec_type,'video');
    assert.equal(after[0].codec_name,before[0].codec_name);assert.equal(after[0].nb_frames,before[0].nb_frames);assert.equal(after[0].width,64);assert.equal(after[0].r_frame_rate,'12/1');
    assert.deepEqual(readdirSync(join(dir,'transient-video')),[]);
  }finally{assert.ok(dir.startsWith(join(root,'video-test-')));rmSync(dir,{recursive:true,force:true});}
});

test('frame fitting retains all four image regions and adds padding rather than cropping',async()=>{
  const {fitImage}=await import('../lib/video.mjs');
  const root=resolve('work'),dir=mkdtempSync(join(root,'fit-test-'));
  try{
    const pixels=Buffer.alloc(80*40*3),colors=[[255,0,0],[0,255,0],[0,0,255],[255,255,0]];
    for(let y=0;y<40;y++)for(let x=0;x<80;x++){const c=colors[(y>=20?2:0)+(x>=40?1:0)];for(let i=0;i<3;i++)pixels[(y*80+x)*3+i]=c[i];}
    const ppm=Buffer.concat([Buffer.from('P6\n80 40\n255\n'),pixels]);
    const bytes=await fitImage(ppm,dir,'1:1'),target=join(dir,'frame.png');writeFileSync(target,bytes);
    const decoded=spawnSync('ffmpeg',['-v','error','-i',target,'-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{windowsHide:true,maxBuffer:8*1024*1024});assert.equal(decoded.status,0);
    const sample=(x,y)=>[...decoded.stdout.subarray((y*1280+x)*3,(y*1280+x)*3+3)];
    assert.deepEqual(sample(160,400),colors[0]);assert.deepEqual(sample(1120,400),colors[1]);assert.deepEqual(sample(160,880),colors[2]);assert.deepEqual(sample(1120,880),colors[3]);assert.deepEqual(sample(640,100),[37,45,40]);assert.deepEqual(sample(640,1180),[37,45,40]);
    assert.deepEqual(readdirSync(join(dir,'transient-video')),[]);
  }finally{assert.ok(dir.startsWith(join(root,'fit-test-')));rmSync(dir,{recursive:true,force:true});}
});
