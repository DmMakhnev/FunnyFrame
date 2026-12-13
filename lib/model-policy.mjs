import { modelOptions } from './model-health.mjs';
import { fail } from './store.mjs';

export const PARAMETER_LABELS={aspect_ratios:'Формат кадра',image_sizes:'Размер изображения',resolutions:'Разрешение видео',durations:'Длительность, секунды',fps:'Кадры в секунду',quality:'Качество'};
export const OPTIONAL_VIDEO_PARAMETERS=['generate_audio','seed','fps','frame_rate','prompt_enhancement'];
export function rejectedVideoParameter(error){
  if(error.providerStatus!==400)return null;
  return OPTIONAL_VIDEO_PARAMETERS.find(key=>new RegExp('\\b'+key+'\\b.{0,60}(?:not supported|unsupported)|(?:unsupported|not supported).{0,30}\\b'+key+'\\b','i').test(error.message||''))||null;
}
export const videoRejectionKey=c=>'video-rejected-parameters:'+c.id+':'+c.protocol+':'+c.model;
export function videoRequestOptions(connection,options={},rejected=[]){
  const profile=modelOptions(connection),result={...options};
  // No sound preference means native model behaviour. A flag inherited from
  // another model is never allowed to turn an unsupported feature on.
  delete result.generate_audio;
  // Native audio output is not evidence that the endpoint accepts a toggle.
  if(profile.audio_parameter&&profile.audio==='required')result.generate_audio=true;
  else if(profile.audio_parameter&&profile.audio!=='none'&&typeof options.generate_audio==='boolean')result.generate_audio=options.generate_audio;
  const catalog=JSON.parse(connection?.catalog||'{}');
  if(catalog.parameters_declared===true||catalog.supported_parameters?.length)for(const key of OPTIONAL_VIDEO_PARAMETERS)if(!catalog.supported_parameters.includes(key))delete result[key];
  for(const key of rejected)if(OPTIONAL_VIDEO_PARAMETERS.includes(key))delete result[key];
  return result;
}
export function policyFor(connection,parameters={},operation){
  const discovered=modelOptions(connection),media=operation.family==='image'||operation.family==='video';
  const keys=operation.family==='image'?['aspect_ratios','image_sizes','quality']:operation.family==='video'?['aspect_ratios','resolutions','durations','fps']:[];
  const allowed={},defaults={};
  for(const key of keys){
    const known=discovered.options[key];
    const legacy=key==='durations'?parameters.durations:key==='resolutions'&&parameters.resolution?[parameters.resolution]:key==='image_sizes'&&parameters.image_size?[parameters.image_size]:null;
    const fallback=key==='aspect_ratios'?['1:1','16:9','9:16','4:3','3:4']:key==='image_sizes'?['1K']:key==='durations'?[5,10]:key==='resolutions'?['720p']:[];
    const requested=parameters.allowed?.[key];
    allowed[key]=requested?.length?requested.filter(v=>!known?.length||known.includes(v)):known?.length?[...known]:legacy?.length?legacy:[...fallback];
    if(!allowed[key].length&&known?.length)allowed[key]=[...known];
    const desired=parameters.defaults?.[key]??(key==='image_sizes'?parameters.image_size:key==='resolutions'?parameters.resolution:undefined);
    defaults[key]=allowed[key].includes(desired)?desired:key==='durations'&&allowed[key].includes(5)?5:key==='resolutions'&&allowed[key].includes('720p')?'720p':allowed[key].includes('1:1')?'1:1':allowed[key][0]??null;
  }
  return {allowed,defaults,styles:Array.isArray(parameters.styles)?parameters.styles:[],source:media?discovered.source:'not-applicable',model_options:discovered.options,source_url:discovered.source_url};
}
export function validatePolicy(connection,parameters,operation){
  const available=modelOptions(connection).options;
  if(parameters.allowed!==undefined){
    if(!parameters.allowed||typeof parameters.allowed!=='object'||Array.isArray(parameters.allowed))throw fail('Варианты пользователя должны быть объектом');
    for(const [key,values] of Object.entries(parameters.allowed)){
      if(!Object.hasOwn(PARAMETER_LABELS,key)||!Array.isArray(values)||values.length>100||values.some(v=>!['number','string'].includes(typeof v)))throw fail('Некорректный список вариантов параметра');
      if(available[key]?.length&&!values.length)throw fail('Нужно разрешить хотя бы один вариант: '+PARAMETER_LABELS[key]);
      if(['fps','quality'].includes(key)&&values.length&&!available[key]?.length)throw fail('Модель не публикует выбор параметра: '+PARAMETER_LABELS[key]);
      if(available[key]?.length&&values.some(v=>!available[key].includes(v)))throw fail('Выбран вариант, который не поддерживается моделью: '+PARAMETER_LABELS[key]);
      if(values.length&&parameters.defaults?.[key]!==undefined&&!values.includes(parameters.defaults[key]))throw fail('Предустановка должна входить в разрешённые варианты: '+PARAMETER_LABELS[key]);
    }
  }
  if(parameters.styles!==undefined&&(!Array.isArray(parameters.styles)||parameters.styles.length>30||parameters.styles.some(x=>typeof x!=='string'||x.length>150)))throw fail('Подсказки стиля: до 30 коротких вариантов');
  return policyFor(connection,parameters,operation);
}
