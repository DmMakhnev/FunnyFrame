// Research-only scene analysis and declarative selection. Not imported by the app.
import {randomInt} from 'node:crypto';
const enums={confidence:['high','medium','low'],style:['photographic','illustration','mixed','uncertain'],region:['foreground','midground','background'],position:['left','center','right'],prominence:['primary','secondary','detail'],kind:['person','animal','creature','object','surface','plant','natural_element','text','image'],properties:['fabric','rigid','soft','liquid','transparent','reflective','loose_part','flexible','flat','organic'],tags:['interior','outdoor','vehicle','air','water','vegetation','shore','built_space']};
const fail=message=>{throw Error(message);};
function shape(v,keys){if(!v||Array.isArray(v)||typeof v!=='object'||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))fail('Неверные поля анализа');}
function string(v,max=220){if(typeof v!=='string'||!v.trim()||v.length>max)fail('Неверная строка анализа');return v.trim();}
function list(v,max,fn){if(!Array.isArray(v)||v.length>max)fail('Неверный список анализа');return v.map(fn);}
function one(v,key){if(!enums[key].includes(v))fail('Неизвестное значение '+key);return v;}
export function parseSceneAnalysis(_run,text){
 const v=JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
 shape(v,['schema_version','style','environment','entities','hypotheses','free_zones','uncertainties']);if(v.schema_version!==1)fail('Неверная версия анализа');one(v.style,'style');
 shape(v.environment,['description','tags','confidence']);string(v.environment.description,400);one(v.environment.confidence,'confidence');list(v.environment.tags,8,x=>one(x,'tags'));
 if(!v.entities?.length)fail('Нет видимых носителей');
 list(v.entities,12,e=>{shape(e,['id','label','kind','region','position','prominence','properties','visible_actions','confidence','evidence']);if(!/^e[1-9]\d*$/.test(e.id))fail('Неверный ID объекта');string(e.label);for(const k of ['kind','region','position','prominence','confidence'])one(e[k],k);list(e.properties,5,x=>one(x,'properties'));list(e.visible_actions,3,x=>string(x));string(e.evidence,300);});
 const ids=new Set(v.entities.map(e=>e.id));if(ids.size!==v.entities.length)fail('Повтор ID объекта');
 list(v.hypotheses,5,h=>{shape(h,['label','confidence','evidence_entity_ids']);string(h.label);one(h.confidence,'confidence');list(h.evidence_entity_ids,12,id=>{if(!ids.has(id))fail('Гипотеза ссылается на неизвестный объект');});});
 list(v.free_zones,5,z=>{shape(z,['id','region','position','description','confidence']);if(!/^z[1-9]\d*$/.test(z.id))fail('Неверный ID зоны');string(z.description);one(z.region,'region');one(z.position,'position');one(z.confidence,'confidence');});
 if(new Set(v.free_zones.map(z=>z.id)).size!==v.free_zones.length)fail('Повтор ID зоны');list(v.uncertainties,8,x=>string(x));return v;
}
export function levelFor(freedom,catalog){if(!Number.isInteger(freedom)||freedom<0||freedom>100)fail('Неверная шкала');return Object.keys(catalog.levels).reduce((a,b)=>Math.abs(+b-freedom)<Math.abs(+a-freedom)?b:a);}
function carriers(analysis,rule){
 const entities=analysis.entities.filter(e=>e.confidence==='high');
 if(rule.source==='environment')return analysis.environment.confidence==='high'?[{id:'environment',label:analysis.environment.description}]:[];
 if(rule.source==='free_zones')return analysis.free_zones.filter(z=>z.confidence==='high').map(z=>({id:z.id,label:z.description,region:z.region,position:z.position}));
 if(rule.source==='actors'){
  const a=entities.filter(e=>['person','animal','creature'].includes(e.kind)),pairs=[];
  for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++)pairs.push({id:a[i].id+'+'+a[j].id,entity_ids:[a[i].id,a[j].id],label:a[i].label+' / '+a[j].label});return pairs;
 }
 if(rule.source!=='entities')fail('Неизвестный источник носителей');
 return entities.filter(e=>(!rule.kinds||rule.kinds.includes(e.kind))&&(!rule.regions||rule.regions.includes(e.region))&&(!rule.prominences||rule.prominences.includes(e.prominence))&&(!rule.properties||rule.properties.every(p=>e.properties.includes(p)))).map(e=>({id:e.id,label:e.label,region:e.region,position:e.position}));
}
export function eligibleOptions(analysis,controls,catalog){
 const level=levelFor(controls.freedom,catalog);if(level==='0')return [];
 return catalog.families.flatMap(f=>{const value=f.values[level];if(!value)return [];const targets=carriers(analysis,value.target);return targets.length?[{family:f.id,name:f.name,value_id:value.id,mechanism:value.mechanism,action:value.action,carriers:targets}]:[];});
}
export function drawEvent(options,usedFamilies=[],choose=n=>randomInt(n)){
 if(!options.length)fail('Нет совместимого направления: нужен пересмотр анализа или справочника');
 let available=options.filter(x=>!usedFamilies.includes(x.family)),reset=false;
 if(!available.length){available=options;reset=true;}
 const pick=a=>{const i=choose(a.length);if(!Number.isInteger(i)||i<0||i>=a.length)fail('Неверный случайный индекс');return {value:a[i],index:i};};
 const family=pick(available),target=pick(family.value.carriers),{carriers:_,...card}=family.value;
 return {selected_event:{...card,carrier:target.value},used_families:[...(reset?[]:usedFamilies),card.family],audit:{eligible_families:options.map(x=>x.family),remaining_families:available.map(x=>x.family),family_index:family.index,carrier_index:target.index,bag_reset:reset}};
}
export function stagedWriterInput({analysis,controls,catalog,selected=null,duration=5,request='Новая фантазия'}){
 const level=levelFor(controls.freedom,catalog);return {schema_version:1,user_request:request,scene_analysis:analysis,controls,duration_request:duration,scope_rule:catalog.levels[level],eligible_options:eligibleOptions(analysis,controls,catalog),selected_event:selected,metaphors_enabled:false};
}
