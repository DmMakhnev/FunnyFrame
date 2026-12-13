import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {imageInfo} from './media.mjs';
import {fail} from './store.mjs';
export function photoGeometry(info,ratio){
 const [rw,rh]=ratio.split(':').map(Number);if(!rw||!rh)throw fail('Некорректный формат фотографии');
 if(Math.abs(info.width/info.height-rw/rh)<0.000001)return null;
 const unit=Math.ceil(Math.max(info.width/rw,info.height/rh)),width=unit*rw,height=unit*rh;
 if(width*height>60000000)throw fail('Для сохранения пропорций требуется слишком большой технический кадр. Уменьшите исходную фотографию.');
 return {source_width:info.width,source_height:info.height,width,height,x:Math.floor((width-info.width)/2),y:Math.floor((height-info.height)/2)};
}
async function transform(bytes,directory,filter){
 const base=join(directory,'transient-photo');mkdirSync(base,{recursive:true});const folder=mkdtempSync(join(base,'geometry-')),source=join(folder,'input'),target=join(folder,'output.png');
 try{writeFileSync(source,bytes);await new Promise((resolve,reject)=>{
 const child=spawn('ffmpeg',['-nostdin','-v','error','-threads','1','-i',source,'-vf',filter,'-frames:v','1','-threads','1',target],{windowsHide:true,stdio:'ignore'});const timer=setTimeout(()=>{child.kill();reject(fail('Не удалось подготовить пропорции фотографии',503));},30000);
 child.once('error',()=>{clearTimeout(timer);reject(fail('Не удалось подготовить фотографию',503));});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(fail('Не удалось подготовить фотографию',422));});
 });const result=readFileSync(target);imageInfo(result);return result;}finally{rmSync(folder,{recursive:true,force:true});}
}
export function padPhoto(bytes,directory,g){return transform(bytes,directory,`pad=${g.width}:${g.height}:${g.x}:${g.y}:color=0x252d28,setsar=1`);}
export async function cropPhoto(bytes,directory,g){
 const info=imageInfo(bytes),r=g.source_width/g.source_height;
 let width=Math.round(info.width*g.source_width/g.width),height=Math.round(info.height*g.source_height/g.height);
 if(width/height>r)width=Math.round(height*r);else height=Math.round(width/r);
 const x=Math.min(info.width-width,Math.round(info.width*g.x/g.width)),y=Math.min(info.height-height,Math.round(info.height*g.y/g.height));
 return transform(bytes,directory,`crop=${width}:${height}:${x}:${y},setsar=1`);
}
