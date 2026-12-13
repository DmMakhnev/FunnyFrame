import {spawn} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

export async function removeAudio(bytes,directory){
  const folder=resolve(directory,'transient-video');mkdirSync(folder,{recursive:true});
  const stem=randomUUID(),source=join(folder,stem+'-source.mp4'),target=join(folder,stem+'-silent.mp4');
  try{
    writeFileSync(source,bytes,{flag:'wx'});
    await new Promise((done,reject)=>{
      const process=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-i',source,'-map','0:v:0','-c:v','copy','-an','-movflags','+faststart',target],{windowsHide:true,stdio:'ignore'});
      const timer=setTimeout(()=>{process.kill();reject(new Error('Истекло время удаления звуковой дорожки'));},60000);
      process.once('error',()=>{clearTimeout(timer);reject(new Error('Для удаления звука требуется установленный FFmpeg'));});
      process.once('exit',code=>{clearTimeout(timer);code===0?done():reject(new Error('Не удалось удалить звук из полученного ролика'));});
    });
    return readFileSync(target);
  }finally{for(const file of [source,target])try{unlinkSync(file);}catch(error){if(error.code!=='ENOENT')throw error;}}
}

export async function fitImage(bytes,directory,ratio){
  if(!/^\d{1,3}:\d{1,3}$/.test(ratio))throw new Error('Некорректный формат кадра');
  const [x,y]=ratio.split(':').map(Number);if(!x||!y)throw new Error('Некорректный формат кадра');const unit=Math.floor(1280/Math.max(x,y)),w=x*unit,h=y*unit;
  const folder=resolve(directory,'transient-video');mkdirSync(folder,{recursive:true});const name=randomUUID(),source=join(folder,name+'-source-image'),target=join(folder,name+'-frame.png');
  try{writeFileSync(source,bytes,{flag:'wx'});await new Promise((done,reject)=>{const process=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-i',source,'-vf',`scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x252d28`,'-frames:v','1',target],{windowsHide:true,stdio:'ignore'});const timer=setTimeout(()=>{process.kill();reject(new Error('Истекло время подготовки кадра'));},60000);process.once('error',()=>{clearTimeout(timer);reject(new Error('Для подготовки формата кадра требуется FFmpeg'));});process.once('exit',code=>{clearTimeout(timer);code===0?done():reject(new Error('Не удалось подготовить формат кадра'));});});return readFileSync(target);}finally{for(const file of [source,target])try{unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
