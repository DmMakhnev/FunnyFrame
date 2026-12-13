import { readFileSync } from 'node:fs';

export const DEFAULT_PROMPTS=JSON.parse(readFileSync(new URL('../defaults/operation-prompts.json',import.meta.url),'utf8'));
export const CAPABILITIES={text:'Текстовые задания (LLM)',vision:'Понимание изображений',image:'Генерация изображений',image_edit:'Изменение изображений',video:'Анимация по изображению',stt:'Распознавание речи',tts:'Синтез речи — на будущее'};
export const OPERATIONS=[
  {id:'normalize',name:'Нормализация замысла',capability:'text',family:'text'},
  {id:'prompt_image',name:'Подготовка промпта иллюстрации',capability:'text',family:'text'},
  {id:'prompt_video',name:'Подготовка промпта анимации',capability:'text',family:'text'},
  {id:'describe_image',name:'Описание изображения',capability:'vision',family:'text'},
  {id:'plan',name:'План создания сцены',capability:'vision',family:'text'},
  {id:'direct_fantasy',name:'Новая фантазия — художественная постановка V1',capability:'vision',family:'text'},
  {id:'plan_fantasy',name:'Старая фантазия — творческий планировщик',capability:'vision',family:'text'},
  {id:'plan_dream',name:'Как во сне — план преобразования',capability:'vision',family:'text'},
  {id:'image',name:'Генерация иллюстрации',capability:'image',family:'image'},
  {id:'character',name:'Референс персонажа',capability:'image',family:'image'},
  {id:'setting',name:'Референс обстановки',capability:'image',family:'image'},
  {id:'image_restore_color',name:'Восстановление и цветность · пресет · 2K',capability:'image_edit',family:'image'},
  {id:'image_color',name:'Естественная цветность фотографии · 2K',capability:'image_edit',family:'image'},
  {id:'image_restore',name:'Реставрация фотографии · 2K',capability:'image_edit',family:'image'},
  {id:'image_edit',name:'Изменение изображения',capability:'image_edit',family:'image'},
  {id:'video',name:'Анимация изображения / фотографии',capability:'video',family:'video'},
  {id:'stt',name:'Распознавание диктовки',capability:'stt',family:'audio'}
];
export const PROVIDERS={
  RouterAI:{base_url:'https://routerai.ru/api/v1',protocol:'routerai',currency:'RUB'},
  'RouterAI Images':{base_url:'https://routerai.ru/api/v1',protocol:'routerai-images',currency:'RUB'},
  DeepSeek:{base_url:'https://api.deepseek.com',protocol:'chat',currency:'USD'},
  'Yandex AI Studio':{base_url:'https://ai.api.cloud.yandex.net/v1',protocol:'yandex-responses',currency:'RUB'},
  'Yandex SpeechKit':{base_url:'https://stt.api.cloud.yandex.net',protocol:'yandex-stt',currency:'RUB'}
};
export const operationById=id=>OPERATIONS.find(o=>o.id===id);
export const capabilitiesOf=c=>JSON.parse(c?.capabilities||'[]');
export function compatible(c,op){return !!c && capabilitiesOf(c).includes(op.capability);}
export function executable(c,op){return !!c && !op.planned && (c.protocol==='yandex-stt'&&op.id==='stt'||c.protocol==='routerai-images'&&op.family==='image'||c.protocol==='routerai'&&op.family!=='audio'||['chat','yandex-responses'].includes(c.protocol)&&op.family==='text');}
export function modalities(c){const caps=capabilitiesOf(c);return {input:[...new Set(caps.flatMap(x=>({text:['text'],vision:['text','image'],image:['text','image'],image_edit:['text','image'],video:['text','image'],stt:['audio'],tts:['text']}[x]||[])))],output:[...new Set(caps.map(x=>({text:'text',vision:'text',image:'image',image_edit:'image',video:'video',stt:'text',tts:'audio'}[x])).filter(Boolean))]};}
export function userPart(payload){
  const bodyViews=new Set(['full_body','full_body_front','full_body_side']);
  const references=(payload.references||[]).map((x,i)=>({image_index:i+1,id:x.id,label:x.label||x.title,role:x.role||null,title:x.title,...(x.character_id?{character_id:x.character_id,character_view:x.character_view,character_reference_purpose:bodyViews.has(x.character_view)?'body_proportions':'facial_appearance'}:{})}));
  const characters=[...new Set(references.map(r=>r.character_id).filter(Boolean))].map(id=>{const views=references.filter(r=>r.character_id===id);return {character_id:id,name:views[0].title,reference_ids:views.map(r=>r.id),appearance_reference_ids:views.filter(r=>r.character_reference_purpose==='facial_appearance').map(r=>r.id),proportions_reference_ids:views.filter(r=>r.character_reference_purpose==='body_proportions').map(r=>r.id)};});
  const rules=characters.length?'Персонажи заданы отдельными карточками: '+characters.length+'. Разные character_id — разные самостоятельные персонажи, даже при похожей внешности или одинаковых именах. Не объединяй их в одного персонажа. Несколько изображений с ОДНИМ character_id — ракурсы одного и того же персонажа, а не дополнительные участники. Если пользователь просит добавить выбранных персонажей, добавь каждого из перечисленных отдельно; не сокращай их число. Исключение — явная просьба пользователя использовать только часть или использовать персонажа лишь как референс стиля. Существующий главный герой исходной сцены учитывается отдельно. В плане и инструкции явно перечисли каждого выбранного персонажа по имени и соответствующему материалу.':'';
  const proportions=characters.length?'Назначение видов персонажа: портреты задают узнаваемую внешность лица; ростовые виды (proportions_reference_ids) задают телосложение и пропорции фигуры. Если ростовые виды переданы, обязательно используй их для соотношения головы, плеч, корпуса и конечностей; отрази это в плане и задании генератору. Не увеличивай голову из-за крупного плана портретного референса. Сохраняй характерные пропорции именно этого персонажа и его стиля, включая животных и вымышленных существ, с учётом явно запрошенных пользователем изменений. Если ростовых видов нет или proportions_reference_ids пуст, продолжай по имеющимся изображениям и описанию: не требуй дополнительных видов, не блокируй генерацию и не утверждай, что неизвестные пропорции подтверждены референсом. Не превращай крупность портрета в указание масштаба головы в новой сцене.':'';
  return [payload.additional_prompt||payload.description,rules,proportions,JSON.stringify({...(['restoration','colorization'].includes(payload.processing_profile)&&payload.additional_prompt===payload.description?{}:{description:payload.description}),style:payload.style||null,kind:payload.kind||null,ratio:payload.ratio||null,duration:payload.duration||null,references,...(characters.length?{character_instances:characters}:{})})].filter(Boolean).join('\n\n');
}
export function buildPrompt(payload){return [payload.system_prompt||'',userPart(payload)].filter(Boolean).join('\n\n');}
