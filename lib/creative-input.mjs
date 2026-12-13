import {DEFAULT_PROMPTS} from './operations.mjs';
import {CREATIVE_LIBRARY,activeCreativeLibrary} from './creative-fantasy.mjs';
import {CREATIVE_SCENE_CONTRACT} from './creative-scene.mjs';

// Shared by the live workflow and the offline experiment bench.
export function creativeScopeRule(controls){
  const rules=DEFAULT_PROMPTS.creative_scope_rules,keys=Object.keys(rules);
  const key=keys.reduce((a,b)=>Math.abs(Number(b)-(controls?.freedom??75))<Math.abs(Number(a)-(controls?.freedom??75))?b:a);
  return rules[key];
}
export function directorInput({request,experiment,durations,materials=[],previousIdeas=[],library}){
  const history=CREATIVE_LIBRARY.settings?.history_enabled!==false;
  return {schema_version:1,user_request:request,controls:experiment.controls,animate:experiment.animate,duration_request:experiment.duration_request,available_durations:durations,materials,metaphors_enabled:experiment.metaphors_enabled!==false,techniques:library||activeCreativeLibrary(experiment.metaphors_enabled!==false),history_enabled:history,previous_ideas:history?previousIdeas:[],selected_scope_rule:creativeScopeRule(experiment.controls),...(experiment.animate?{creative_scene_contract:CREATIVE_SCENE_CONTRACT}: {})};
}
export function controlledPlannerInput({request,experiment,brief,materials=[],catalog,revisionContext}){
  return {user_request:request,has_source:true,materials,available_operations:catalog,creative_brief:brief,creative_options:experiment,selected_scope_rule:creativeScopeRule(experiment.controls),...(experiment.animate?{creative_scene_contract:{version:CREATIVE_SCENE_CONTRACT.version,execution:'Передай принятую постановку без сокращения; выбранный исходник уже готов, только video. Длительность пользователя приоритетна, иначе duration_request режиссёра, только из доступных значений.'}}:{}),...(revisionContext?{revision_context:revisionContext}:{})};
}
