export const FANTASY_CONTROLS=[
 ['freedom','Масштаб метаморфозы','0 — обычная анимация; 1 — одна маленькая странность; 2 — одно заметное превращение; 3 — радикальное изменение сцены.'],
 ['connection','Смысловая связь','Свободная, ассоциативная или тесная связь с исходником. Это не сила эффекта.'],
 ['humor','Юмор','Нет, лёгкий или выраженный. Юмор не увеличивает масштаб превращения.'],
 ['grotesque','Гротеск','Нет, умеренный или выраженный. Преувеличение форм независимо от юмора.']
];
export const CONTROL_VALUES={freedom:[0,33,67,100],connection:[0,50,100],humor:[0,50,100],grotesque:[0,50,100]};
export const CONTROL_LABELS={freedom:['Обычная анимация','Маленькая странность','Превращение','Радикально'],connection:['Свободная','Ассоциативная','Тесная'],humor:['Нет','Лёгкий','Выраженный'],grotesque:['Нет','Умеренный','Выраженный']};
export const controlLevel=(n,id='freedom')=>CONTROL_VALUES[id].reduce((best,v,i,a)=>Math.abs(v-(Number(n)||0))<Math.abs(a[best]-(Number(n)||0))?i:best,0);
export const controlValue=(id,level)=>CONTROL_VALUES[id][Number(level)]??CONTROL_VALUES[id][0];
export const controlLabel=(id,n)=>CONTROL_LABELS[id][controlLevel(n,id)];
export function durationHint(animate,seconds){return !animate?'Для иллюстрации длительность не применяется.':seconds>10?'Длиннее 10 с: стоимость обычно выше. Для короткой фантазии рекомендуем 5–10 с; длинный ролик можно выбрать осознанно.':'Рекомендуем 5–10 с для короткой фантазии. Более длинные ролики обычно дороже; оценка ниже меняется при выборе.';}
export function durationTrack(durations){const last=durations.findLastIndex(n=>n<=10);return '--recommended-end:'+(last<0?0:last===durations.length-1?100:(last+.5)/(durations.length-1)*100)+'%';}
export function durationChoices(state){return [...new Set(state.quotes.video?.policy?.allowed?.durations||[])].filter(n=>Number.isInteger(n)&&n>0).sort((a,b)=>a-b);}
export function fantasySelection(draft,state){
  const durations=durationChoices(state),preferred=draft.fantasy_duration??state.quotes.video?.policy?.defaults?.durations;
  return {animate:draft.fantasy_animate!==false,durations,seconds:durations.includes(preferred)?preferred:durations[0]??null};
}
export function estimateFantasy(draft,state){
  const {animate,seconds}=fantasySelection(draft,state),operations=['direct_fantasy','plan',animate?'video':'image_edit'];
  const parts=operations.map(op=>{
    const q=state.quotes[op];if(!q)return null;
    const hint=q.price_hint,amount=op==='video'?(seconds?(hint?.per_second!=null?hint.per_second*seconds:(q.policy?.defaults?.durations?q.estimate*seconds/q.policy.defaults.durations:null)):null):hint?.amount??q.estimate;
    return Number.isFinite(amount)&&amount>=0?{amount,basis:hint?.basis||'admin'}:null;
  });
  return parts.some(p=>p===null)?null:{amount:Math.round(parts.reduce((sum,p)=>sum+p.amount,0)),usesAdmin:parts.some(p=>p.basis!=='recent')};
}
export function fantasyCostMarkup(draft,state){
  const price=estimateFantasy(draft,state),{animate,seconds}=fantasySelection(draft,state);
  return `<strong>Ориентировочная стоимость: ${price?'≈ '+new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(price.amount/1000)+' ед.':'уточняется'}</strong><p class="input-hint">${animate?'Видео'+(seconds?' · '+seconds+' с':''):'Иллюстрация'} · включая замысел и план. ${!price?'Нужны настройки моделей для оценки.':price.usesAdmin?'Оценка частично основана на настройках администратора.':'По предыдущим списаниям этой модели.'} Очень приблизительно: итоговое списание может отличаться. Творческие уровни сами по себе тариф не меняют.</p>`;
}
export function updateFantasySettings(root,draft,state){
  if(draft.fantasy_engine!=='new')return;
  const selection=fantasySelection(draft,state),duration=root.querySelector('#fantasy-duration');
  if(duration){duration.style.setProperty('--recommended-end',durationTrack(selection.durations).split(':')[1]);duration.classList.toggle('long-duration',selection.animate&&selection.seconds>10);const hint=root.querySelector('#fantasy-duration-hint');if(hint)hint.textContent=durationHint(selection.animate,selection.seconds);duration.disabled=!selection.animate||!selection.durations.length;const out=duration.closest('label')?.querySelector('output');if(out)out.textContent=selection.animate&&selection.seconds?selection.seconds+' с':'Не применяется';duration.setAttribute('aria-valuetext',selection.animate&&selection.seconds?selection.seconds+' секунд':'Для иллюстрации не применяется');}
  const cost=root.querySelector('[data-fantasy-cost]');if(cost)cost.innerHTML=fantasyCostMarkup(draft,state);
}
