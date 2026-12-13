import {decodeCreativeJson} from './creative-json.mjs';
import {readFileSync} from 'node:fs';
import {fail} from './store.mjs';

export const CREATIVE_MODE='controlled_fantasy_v1';
export const CREATIVE_LIBRARY=JSON.parse(readFileSync(new URL('../defaults/creative-techniques-v1.json',import.meta.url),'utf8'));
export function activeCreativeLibrary(metaphorsEnabled=CREATIVE_LIBRARY.settings?.metaphors_enabled!==false){return {...CREATIVE_LIBRARY,settings:{...CREATIVE_LIBRARY.settings,metaphors_enabled:metaphorsEnabled},categories:Object.fromEntries(Object.entries(CREATIVE_LIBRARY.categories).filter(([key])=>metaphorsEnabled||key!=='metaphors'))};}
export const CONTROL_DEFAULTS={freedom:75,connection:65,humor:20,grotesque:25};
export function creativeOptions(value,durations=[]){
  if(!value||value.mode!==CREATIVE_MODE)throw fail('Неизвестный режим новой фантазии');
  const controls={};
  for(const [key,fallback] of Object.entries(CONTROL_DEFAULTS)){
    const n=value.controls?.[key]??fallback;
    if(!Number.isInteger(n)||n<0||n>100)throw fail('Настройки фантазии: целое число от 0 до 100');
    controls[key]=n;
  }
  const animate=value.animate!==false,duration=value.duration_request;
  if(duration!=null&&(!animate||!Number.isInteger(duration)||!durations.includes(duration)))throw fail('Выберите доступную длительность анимации');
  return {mode:CREATIVE_MODE,control_schema:'semantic-v2',metaphors_enabled:CREATIVE_LIBRARY.settings?.metaphors_enabled!==false,controls,animate,...(duration!=null?{duration_request:duration}:{})};
}
export function parseCreativeBrief(text,{materials=[],durations=[],onRepair,requireLivingScene=false}={}){
  let v,removed;try{({value:v,removed}=decodeCreativeJson(text));}catch{throw fail('Режиссёр вернул нечитаемую постановку. Ответ сохранён; генерации не запущены.');}
  const keys=['schema_version','title','intent','anchors','transformation','development','ending','constraints','technique_ids','material_roles','duration_request','scope','scene_facts','mechanism','baseline_motion'];
  if(!v||Array.isArray(v)||v.schema_version!==1||Object.keys(v).some(k=>!keys.includes(k)))throw fail('Неверный формат художественной постановки');
  const string=(s,max)=>{if(typeof s!=='string'||!s.trim()||s.length>max)throw fail('Неполная или слишком длинная художественная постановка');return s.trim();};
  const list=(a,max,min=0)=>{if(!Array.isArray(a)||a.length<min||a.length>max)throw fail('Неверный список в художественной постановке');return a.map(s=>string(s,600));};
  const brief={schema_version:1,title:string(v.title,120),intent:string(v.intent,1000),anchors:list(v.anchors,6,1),transformation:string(v.transformation,2000),development:list(v.development,5,1),ending:string(v.ending,1000),constraints:list(v.constraints,8)};
  if(requireLivingScene||v.baseline_motion!==undefined)brief.baseline_motion=string(v.baseline_motion,700);
  if(v.scene_facts!==undefined)brief.scene_facts=list(v.scene_facts,6,3);
  if(v.mechanism!==undefined){if(!['behavior','visitor','transformation','comic_situation'].includes(v.mechanism))throw fail('Неизвестный ведущий механизм');brief.mechanism=v.mechanism;}
  if(v.scope!==undefined){if(!v.scope||Array.isArray(v.scope)||Object.keys(v.scope).some(k=>!['target','location','preserved'].includes(k)))throw fail('Неверная область события');brief.scope={target:string(v.scope.target,600),location:string(v.scope.location,600),preserved:list(v.scope.preserved,8,1)};}
  if(v.technique_ids!==undefined){const allowed=new Set(Object.values(CREATIVE_LIBRARY.categories).flat().map(x=>x.id));brief.technique_ids=list(v.technique_ids,8);if(brief.technique_ids.some(x=>!allowed.has(x)))throw fail('Постановка ссылается на неизвестный художественный приём');}
  if(v.material_roles!==undefined){if(!Array.isArray(v.material_roles)||v.material_roles.length>5)throw fail('Неверные роли материалов постановки');brief.material_roles=v.material_roles.map(r=>{if(!r||!materials.some(m=>m.id===r.id)||!['auto','character','setting','style'].includes(r.role))throw fail('Постановка ссылается на недоступный материал');return {id:r.id,role:r.role};});}
  if(v.duration_request!=null){if(!Number.isInteger(v.duration_request)||!durations.includes(v.duration_request))throw fail('Длительность постановки недоступна модели');brief.duration_request=v.duration_request;}
  if(removed)onRepair?.({kind:'redundant_root_brace',removed});
  return brief;
}
