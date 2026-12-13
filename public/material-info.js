import {fileSize} from './media-viewer.js';
import {sourceRatio} from './creation-policy.js';
export function readableRatio(a){const ratio=sourceRatio({...a,ratio:a.generation?.ratio||a.ratio});if(!['1:1','4:3','3:4','16:9','9:16','3:2','2:3','21:9'].includes(ratio))return '';const [w,h]=ratio.split(':').map(Number);return (a.width&&a.height&&Math.abs(a.width/a.height-w/h)>.0001?'≈ ':'')+ratio;}
const cache=new Map();
export function materialFacts(a){const g=a.generation||a,parts=[(a.width&&a.height||g.ratio||a.ratio)?readableRatio(a):null,a.width&&a.height?`${a.width} × ${a.height} px`:null,g.image_size||g.resolution,Number.isFinite(a.file_size)?fileSize(a.file_size):null,a.mime?.split('/')[1]?.toUpperCase(),g.style===null?null:g.style||null,(a.duration||g.duration)?`${a.duration||g.duration} с`:null,a.has_audio===true?'Со звуком':a.has_audio===false?'Без звука':null];return parts.filter(Boolean).join(' · ')||'Характеристики неизвестны';}
export function materialInfo(a,E){if(!a)return '';const facts=cache.get(a.id),remote=/^[a-f0-9]{32}$/.test(a.id||'')&&a.url?.startsWith('/media/');return `<details class="material-info material-info-popover" ${remote?`data-material-info="${a.id}"`:''}><summary aria-label="Характеристики" title="Характеристики">ⓘ</summary><p class="material-facts">${E(materialFacts({...a,...facts}))}</p></details>`;}
export async function loadMaterialInfo(id,api,root){if(!cache.has(id))cache.set(id,await api('/api/assets/'+id+'/info'));const value=cache.get(id);for(const el of root.querySelectorAll('[data-material-info]'))if(el.dataset.materialInfo===id)el.querySelector('.material-facts').textContent=materialFacts(value);return value;}

const pendingInfo=new Map();
export async function loadPlanMaterialInfo(root,api){
 for(const field of root.querySelectorAll('[data-plan-material-info]')){
  const id=field.dataset.planMaterialInfo;if(!/^[a-f0-9]{32}$/.test(id))continue;
  try{if(!cache.has(id)){if(!pendingInfo.has(id))pendingInfo.set(id,api('/api/assets/'+id+'/info').then(value=>{cache.set(id,value);return value;}).finally(()=>pendingInfo.delete(id)));await pendingInfo.get(id);}if(field.isConnected)field.textContent=materialFacts(cache.get(id));}catch{}
 }
}
