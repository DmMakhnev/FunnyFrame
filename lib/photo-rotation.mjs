import {spawn} from 'node:child_process';
import {readFileSync,existsSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {id,now,fail} from './store.mjs';
import {imageInfo} from './media.mjs';

// A physical, lossless rotation of a private copy. Existing references remain immutable.
export async function rotatePhoto(store,source,check,attach){
 if(!['image/jpeg','image/png'].includes(source.mime))throw fail('Повернуть можно фотографию PNG или JPEG');
 const aid=id(),filename=aid+'.png',target=join(store.directory,'media',filename);
 try{
  await new Promise((resolve,reject)=>{
   const child=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-threads','1','-i',join(store.directory,'media',source.path),'-vf','transpose=clock','-frames:v','1','-threads','1',target],{windowsHide:true,stdio:'ignore'});
   const timeout=setTimeout(()=>{child.kill();reject(fail('Поворот занял слишком много времени. Повторите попытку.',503));},30000);
   child.once('error',()=>{clearTimeout(timeout);reject(fail('Не удалось повернуть фотографию',503));});child.once('exit',code=>{clearTimeout(timeout);code===0?resolve():reject(fail('Не удалось повернуть фотографию',422));});
  });
  const bytes=readFileSync(target),info=imageInfo(bytes);
  store.transaction(()=>{
   check();
   store.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,parent_id,created) VALUES(?,?,?,?,?,?,?,?,?,?)',aid,source.user_id,'illustration',source.title,source.group_id,filename,info.mime,info.ratio,source.id,now());
   attach({id:aid,...info});
  });return {id:aid,...info};
 }catch(error){if(existsSync(target))unlinkSync(target);throw error;}
}
