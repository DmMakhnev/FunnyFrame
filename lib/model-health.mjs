import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { now,fail } from './store.mjs';

const profiles=JSON.parse(readFileSync(new URL('../defaults/model-profiles.json',import.meta.url),'utf8'));
const optionKeys={aspect_ratios:['supported_aspect_ratios','aspect_ratios'],resolutions:['supported_resolutions','resolutions'],image_sizes:['supported_image_sizes','image_sizes'],sizes:['supported_sizes','sizes'],durations:['supported_durations','durations'],fps:['supported_fps','frame_rates','fps'],quality:['supported_quality','quality_levels']};
export function catalogEntry(row){
  const options={};
  for(const [key,names] of Object.entries(optionKeys)){
    const list=names.map(n=>row[n]??row.parameters?.[n]??row.video_parameters?.[n]??row.image_parameters?.[n]).find(Array.isArray);
    if(list)options[key]=[...new Set(list.filter(v=>typeof v==='number'?Number.isFinite(v)&&v>0:typeof v==='string'&&/^[\w.:/-]{1,32}$/.test(v)))];
  }
  const audio=['none','required','optional'].includes(row.audio_generation)?row.audio_generation:row.always_generates_audio===true?'required':row.supports_audio===false?'none':undefined;
  return {id:row.id,options,...(Number.isInteger(row.max_image_references)&&row.max_image_references>=0?{max_image_references:row.max_image_references}:{}),...(audio?{audio}:{}),parameters_declared:Array.isArray(row.supported_parameters),input:row.input_modalities||row.architecture?.input_modalities||[],output:row.output_modalities||row.architecture?.output_modalities||[],supported_parameters:Array.isArray(row.supported_parameters)?row.supported_parameters.filter(x=>typeof x==='string'&&/^\w{1,50}$/.test(x)):[]};
}
export function modelOptions(connection){
  const catalog=JSON.parse(connection?.catalog||'{}'),manual=JSON.parse(connection?.catalog_override||'{}'),profile=profiles[connection?.model];
  const declared=catalog.parameters_declared===true||catalog.supported_parameters?.length>0;
  const audioParameter=declared?catalog.supported_parameters.includes('generate_audio'):catalog.audio==='optional'?true:profile?.audio_parameter===true;
  return {options:{...(profile?.options||{}),...(catalog.options||{}),...manual},audio:catalog.audio||profile?.audio||'unknown',audio_parameter:audioParameter,source:Object.keys(manual).length?'manual':Object.keys(catalog.options||{}).length?'catalog':profile?'documentation':'unknown',source_url:profile?.source||null,checked_at:catalog.checked_at||profile?.checked||null};
}
export class ModelHealth {
  constructor(store,transport=fetch){this.s=store;this.fetch=transport;this.pending=new Map();this.closed=false;}
  async read(c,path,method='GET'){
    const result=await this.fetch(c.base_url+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:(c.protocol.startsWith('yandex')?'Api-Key ':'Bearer ')+this.s.decrypt(c.secret),...(c.project&&c.protocol.startsWith('yandex')?{'x-folder-id':c.project}:{})}});
    if(!result.ok)throw Object.assign(new Error('HTTP'),{status:result.status});
    if(method==='HEAD')return null;
    const chunks=[];let length=0;for await(const chunk of result.body){length+=chunk.length;if(length>8000000)throw new Error('Catalog too large');chunks.push(chunk);}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  check(id){
    if(this.pending.has(id))return this.pending.get(id);
    const c=this.s.one('SELECT * FROM connections WHERE id=? AND deleted_at IS NULL',id);
    if(!c)throw fail('Модель не найдена',404);
    if(!c.enabled)return Promise.resolve({state:'disabled',message:'Модель отключена'});
    this.s.run('UPDATE connections SET health=? WHERE id=?',JSON.stringify({state:'checking',message:'Проверяем API и каталог…',checkedAt:now()}),id);
    const promise=this.probe(c).finally(()=>this.pending.delete(id));this.pending.set(id,promise);return promise;
  }
  async probe(c){
    const started=performance.now();let health,catalog=null;
    try{
      if(c.protocol==='yandex-stt'){
        try{await this.read(c,'/speech/v1/stt:recognize','HEAD');}catch(e){if(![400,405,415].includes(e.status))throw e;}
        health={state:'warning',apiAvailable:true,modelListed:false,scope:'endpoint',message:'Сервис отвечает. Ключ и распознавание не подтверждены: для этого нужен отдельный запрос STT.'};
      }else{
        let path=c.protocol==='routerai'&&JSON.parse(c.capabilities).includes('video')?'/videos/models':'/models',body;
        try{body=await this.read(c,path);}catch(e){if(path==='/videos/models'&&[403,404,405].includes(e.status)){path='/models';body=await this.read(c,path);}else throw e;}
        const list=Array.isArray(body.data)?body.data:Array.isArray(body.models)?body.models:[];
        const row=list.find(x=>x.id===c.model||x.id?.split('@')[0]===c.model);
        if(row)catalog={...catalogEntry(row),checked_at:now()};
        health={state:row?'available':'warning',apiAvailable:true,modelListed:!!row,scope:'catalog',message:row?'API отвечает, модель найдена в каталоге. Генерация не проверялась.':'API отвечает, но точное имя модели не найдено. Генерация не подтверждена.',endpoint:path};
      }
    }catch(e){health={state:'error',apiAvailable:false,modelListed:false,scope:'catalog',message:e.status===401?'Сервис отклонил ключ (HTTP 401)':e.status===403?'Нет доступа к проверке (HTTP 403)':e.status?'Сервис вернул HTTP '+e.status:'Не удалось связаться с сервисом за время проверки',httpStatus:e.status||null};}
    health={...health,checkedAt:now(),latencyMs:Math.round(performance.now()-started),generationVerified:false};
    if(!this.closed){this.s.run('UPDATE connections SET health=?,catalog=COALESCE(?,catalog) WHERE id=? AND revision=? AND deleted_at IS NULL',JSON.stringify(health),catalog?JSON.stringify(catalog):null,c.id,c.revision);}
    return health;
  }
  async checkAll(ids){
    const selected=this.s.all('SELECT id FROM connections WHERE enabled=1 AND deleted_at IS NULL').filter(c=>!ids||ids.includes(c.id));
    const results=[];let cursor=0;
    await Promise.all([0,1].map(async()=>{while(cursor<selected.length){const c=selected[cursor++];results.push({id:c.id,...await this.check(c.id)});}}));
    return results;
  }
}
