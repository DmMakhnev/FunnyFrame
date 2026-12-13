import {controlLabel} from './fantasy-settings.js';

export function animationDescription(text=''){
  try{
    const [first,...comments]=text.split('\n'),packet=JSON.parse(first),b=packet.accepted_brief;
    if(!packet.creative_scene_contract||!b)return text;
    return [b.baseline_motion,b.transformation,...(b.development||[]),b.ending,...(b.constraints||[]),...comments].filter(Boolean).join('\n');
  }catch{return text;}
}

export function creativeBriefView({w,draft,state,E}){
  const brief=w?.context?.director?.brief;if(!brief)return '';
  const exp=w.context.experiment||{},waiting=w.state==='brief_review',editing=waiting&&draft.fantasy_open;
  const labels=[['freedom','Свобода'],['connection','Связь'],['humor','Юмор'],['grotesque','Гротеск']];
  const duration=exp.duration_request??brief.duration_request;
  const summary=[...labels.map(([id,label])=>exp.control_schema==='semantic-v2'?`${label}: ${controlLabel(id,exp.controls?.[id])}`:`${label} ${Math.max(0,Math.min(5,Math.round((Number(exp.controls?.[id])||0)/20)))}/5`),exp.animate===false?'Иллюстрация':`Видео${duration?' '+duration+' с':''}`].join(' · ');
  return `<details class="creative-brief" ${waiting||w.state==='plan_review'?'open':''}><summary>Замысел: ${E(brief.title)}</summary><p class="input-hint creative-levels">${E(summary)}</p>${brief.scope?`<p><strong>Где происходит:</strong> ${E(brief.scope.location)}</p><p><strong>Меняется / происходит:</strong> ${E(brief.scope.target)}</p><p><strong>Без изменений:</strong> ${brief.scope.preserved.map(E).join('; ')}</p>`:''}<p><strong>Идея.</strong> ${E(brief.intent)}</p><p><strong>Сохраняем.</strong> ${(brief.anchors||[]).map(E).join('; ')}</p>${brief.baseline_motion?`<p><strong>Движение сцены.</strong> ${E(brief.baseline_motion)}</p>`:''}<p><strong>Превращение.</strong> ${E(brief.transformation)}</p><ol>${(brief.development||[]).map(text=>`<li>${E(text)}</li>`).join('')}</ol><p><strong>Финал.</strong> ${E(brief.ending)}</p>${brief.constraints?.length?`<details><summary>Ограничения замысла</summary><ul>${brief.constraints.map(text=>`<li>${E(text)}</li>`).join('')}</ul></details>`:''}${waiting?`<p class="input-hint">${editing?'Вы меняете настройки для нового замысла. Текущий вариант сохранён.':'Проверьте сюжет. Планирование и генерация начнутся только после принятия.'}</p>${editing?'<button class="button secondary" data-action="process-return-brief">Вернуться к этому замыслу</button>':'<button class="button" data-action="process-approve-brief">Принять замысел</button><button class="button secondary" data-action="process-rework-brief">Переделать</button><p class="input-hint">Переделать — вернуться к выбранным значениям и пожеланию. Новый замысел оплачивается после нажатия «Поехали».</p>'}`:`<p class="input-hint">${w.context.director.reused_from?'Используем прежний замысел без нового вызова режиссёра.':'Постановка режиссёра; технические операции определяет план.'}</p>`}</details>`;
}
