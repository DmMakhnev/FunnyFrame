import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {templateSampleInfo} from './template-sample.mjs';
import {fail} from './store.mjs';
const run=promisify(execFile);
export async function materialInfo(store,user,aid){const a=store.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',aid,user.id);if(!a)throw fail('Материал не найден',404);const file=join(store.directory,'media',a.path),facts=templateSampleInfo(store,a,file);let video={};if(a.mime.startsWith('video/'))try{const {stdout}=await run('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height:format=duration','-of','json',file],{windowsHide:true,timeout:5000,maxBuffer:100000});const v=JSON.parse(stdout),stream=v.streams?.find(s=>s.codec_type==='video');video={width:stream?.width,height:stream?.height,has_audio:!!v.streams?.some(s=>s.codec_type==='audio'),duration:Number(v.format?.duration)||null};}catch{}const g=facts.generation||{};return {id:a.id,title:a.title,mime:a.mime,...facts,...video,ratio:g.ratio||a.ratio,image_size:g.image_size,resolution:g.resolution,style:g.style??a.style,duration:video.duration||g.duration};}
