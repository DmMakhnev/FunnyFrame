export const PHOTO_SCENE_REQUEST='Восстанови фотографию: аккуратно убери дефекты, улучши резкость и при необходимости выполни естественную колоризацию. Сохрани лица, внешность, композицию и детали. Затем создай короткую спокойную реалистичную анимацию: дыхание, моргание, небольшие естественные движения, без фантастических превращений.';

export function isPhotoProcess(draft,workflow,workflows=[]){
  if(draft.video_intent||draft.assembly||['video','combine'].includes(draft.entry))return false;
  if(draft.entry==='photo')return true;
  const seen=new Set();let w=workflow;
  while(w&&!seen.has(w.id)){
    seen.add(w.id);const c=typeof w.context==='string'?JSON.parse(w.context||'{}'):w.context;
    if(['video','combine'].includes(c?.entry))return false;
    if(c?.entry==='photo'||w.request===PHOTO_SCENE_REQUEST)return true;
    w=workflows.find(p=>p.id===w.parent_id);
  }
  return false;
}
export function processPlanIssue({photo,sourceId,request}){
  if(photo&&!sourceId)return 'Добавьте фотографию для восстановления';
  if(!photo&&!String(request||'').trim())return 'Напишите или надиктуйте, что хотите получить';
  return '';
}
