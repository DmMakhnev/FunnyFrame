import {readFileSync} from 'node:fs';
import {fail} from './store.mjs';

export const CREATIVE_SCENE_CONTRACT=JSON.parse(readFileSync(new URL('../defaults/creative-scene-contract-v2.json',import.meta.url),'utf8'));
export const CREATIVE_SCENE_POLICY='КОНТРАКТ ЖИВОЙ СЦЕНЫ 2026-11-24.v2: Если вход содержит creative_scene_contract, его явные правила уточняют прежние общие художественные рекомендации. Режиссёр возвращает плоский brief с baseline_motion, без обёртки checks. Планировщик определяет допустимые операции и длительность, не сочиняет заново и не сокращает принятую постановку. Для исполнителя accepted_brief — принятая постановка, executor_rules — правила её выполнения. Без creative_scene_contract прежний маршрут сохраняется.';

// Serialize the approved text rather than trusting the planner's paraphrase.
export function creativeExecutionPacket(brief,{duration,request=''}={}){
  const packet={creative_scene_contract:CREATIVE_SCENE_CONTRACT.version,executor_rules:CREATIVE_SCENE_CONTRACT.executor_rules,accepted_brief:brief,duration_seconds:duration,...(request?{user_request:request}:{})};
  const text=JSON.stringify(packet);
  if(text.length>16000)throw fail('Постановка слишком длинная для передачи целиком. Сократите замысел перед генерацией.');
  return text;
}
