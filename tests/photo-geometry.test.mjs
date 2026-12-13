import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {photoGeometry,padPhoto,cropPhoto} from '../lib/photo-geometry.mjs';
import {imageInfo} from '../lib/media.mjs';
test('nonstandard photo is padded without stretching and restored to its original pixel geometry',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','photo-geometry-')),source=join(dir,'source.png');
 try{execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=114x82','-frames:v','1','-threads','1',source],{windowsHide:true});
 const bytes=readFileSync(source),info=imageInfo(bytes),g=photoGeometry(info,'4:3');assert.equal(photoGeometry(info,info.ratio),null);assert.equal(g.width/g.height,4/3);
 const padded=await padPhoto(bytes,dir,g);assert.equal(imageInfo(padded).ratio,'4:3');const cropped=await cropPhoto(padded,dir,g);const out=join(dir,'cropped.png');writeFileSync(out,cropped);assert.equal(imageInfo(cropped).ratio,info.ratio);
 const pixels=file=>execFileSync('ffmpeg',['-v','error','-i',file,'-f','rawvideo','-pix_fmt','rgb24','-'],{windowsHide:true});assert.deepEqual(pixels(source),pixels(out));assert.deepEqual(readFileSync(source),bytes);
 assert.throws(()=>photoGeometry({width:20000,height:3000},'1:1'),/слишком большой/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
