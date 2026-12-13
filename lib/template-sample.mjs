import {readFileSync,statSync} from 'node:fs';
import {imageInfo} from './media.mjs';

// Facts come from the original file and the completed job snapshot, never today's assignment.
export function templateSampleInfo(store,asset,file){
 const facts={file_size:statSync(file).size,width:null,height:null,generation:null};
 if(['image/png','image/jpeg'].includes(asset.mime))try{const info=imageInfo(readFileSync(file));facts.width=info.width;facts.height=info.height;}catch{}
 const job=store.one("SELECT payload FROM jobs WHERE asset_id=? AND state='completed' ORDER BY created DESC LIMIT 1",asset.id||asset.source_id);
 if(job){const p=JSON.parse(job.payload);facts.generation={ratio:p.ratio||null,image_size:p.image_size||p.operation_settings?.image_size||null,resolution:p.resolution||p.operation_settings?.resolution||null,duration:asset.mime.startsWith('video/')?p.duration||null:null,style:typeof p.style==='string'?p.style:null,prompt:p.additional_prompt||p.description||''};}
 return facts;
}
