import {fail} from './store.mjs';
import {policyFor} from './model-policy.mjs';
import {operationById} from './operations.mjs';

export function generationParameters(store,jobs,input){
 if(!['video','combine'].includes(input.entry)||input.generation===undefined)return null;
 const values=input.generation;if(!values||typeof values!=='object'||Array.isArray(values))throw fail('Некорректные параметры генерации');
 const operation=input.entry==='video'?'video':input.source_id?'image_edit':'image',q=jobs.quote(operation);
 if(!q?.ready)throw fail('Для этой операции нужно настроить модель',409);
 const connection=store.one('SELECT * FROM connections WHERE id=?',q.connection_id),policy=policyFor(connection,JSON.parse(q.parameters||'{}'),operationById(operation)),result={};
 for(const [field,key] of [['ratio','aspect_ratios'],['duration','durations'],['resolution','resolutions'],['image_size','image_sizes']]){
  if(values[field]===undefined||values[field]==='')continue;
  if(!(policy.allowed[key]||[]).includes(values[field]))throw fail('Выбранный параметр недоступен модели: '+field,409);
  result[field]=values[field];
 }
 if(values.style!==undefined){if(typeof values.style!=='string'||values.style.length>300)throw fail('Укажите стиль до 300 символов');result.style=values.style;}
 return result;
}
