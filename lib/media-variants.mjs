import {mkdirSync,statSync,existsSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';

// Derived previews never replace originals or become generation references.
export class MediaVariants {
 constructor(directory){this.folder=join(directory,'media-cache');mkdirSync(this.folder,{recursive:true});this.pending=new Map();this.active=0;this.waiting=[];}
 async get(asset,source,kind){
  if(!['thumb','preview','playback','stream'].includes(kind)||!/^image\/(png|jpeg)$|^video\//.test(asset.mime))return {file:source,mime:asset.mime};
  const video=['playback','stream'].includes(kind)&&asset.mime.startsWith('video/');if(['playback','stream'].includes(kind)&&!video)return {file:source,mime:asset.mime};
  const stat=statSync(source),name=`${asset.id}-${stat.size}-${Math.trunc(stat.mtimeMs)}-${kind}-${video?'v2':'v1'}.${video?'mp4':'jpg'}`,file=join(this.folder,name);
  if(existsSync(file))return {file,mime:video?'video/mp4':'image/jpeg'};
  if(!this.pending.has(name))this.pending.set(name,(video?this.createVideo(source,file,kind):this.create(source,file,kind,asset.mime)).finally(()=>this.pending.delete(name)));
  try{await this.pending.get(name);return {file,mime:video?'video/mp4':'image/jpeg'};}catch{return {file:source,mime:asset.mime};}
 }
 async acquire(kind){if(this.active<2){this.active++;return;}await new Promise(resolve=>kind!=='thumb'?this.waiting.unshift(resolve):this.waiting.push(resolve));}
 release(){const next=this.waiting.shift();if(next)next();else this.active--;}
 async createVideo(source,file,kind){
  await this.acquire(kind);const temp=file+'.'+randomUUID()+'.mp4';
  try{await new Promise((resolve,reject)=>{
   const codec=kind==='stream'?['-c','copy']:['-vf',"scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",'-c:v','libx264','-preset','veryfast','-crf','23','-maxrate','3M','-bufsize','6M','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k'];
   const child=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-threads','1','-i',source,'-map','0:v:0','-map','0:a?',...codec,'-threads','1','-movflags','+faststart',temp],{windowsHide:true,stdio:'ignore'});
   const timer=setTimeout(()=>{child.kill();reject(new Error('Video preview timeout'));},90000);child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('Video preview failed'));});
  });renameSync(temp,file);}finally{if(existsSync(temp))unlinkSync(temp);this.release();}
 }
 async create(source,file,kind,mime){
  await this.acquire(kind);
  const temp=file+'.'+randomUUID()+'.jpg',size=kind==='thumb'?240:1600;
  try{
   await new Promise((resolve,reject)=>{
    const child=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-threads','1',...(mime.startsWith('video/')?['-ss','0']:[]),'-i',source,'-vf',`scale=w='min(${size},iw)':h='min(${size},ih)':force_original_aspect_ratio=decrease`,'-frames:v','1','-q:v',kind==='thumb'?'5':'2','-threads','1',temp],{windowsHide:true,stdio:'ignore'});
    const timer=setTimeout(()=>{child.kill();reject(new Error('Preview timeout'));},20000);
    child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('Preview failed'));});
   });renameSync(temp,file);
  }finally{if(existsSync(temp))unlinkSync(temp);this.release();}
 }
}

export function privateMediaHeaders(req,res,file){
 const s=statSync(file),etag=`"${s.size.toString(16)}-${Math.trunc(s.mtimeMs).toString(16)}"`;
 res.setHeader('Cache-Control','private, max-age=0, must-revalidate');res.setHeader('ETag',etag);res.setHeader('Vary','Cookie');
 if(!req.headers.range&&req.headers['if-none-match']===etag){res.writeHead(304);res.end();return true;}return false;
}
