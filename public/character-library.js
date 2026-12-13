// A character is one library item. Source photos and generated angles live in its card.
export function characterAssetIds(card){return new Set([card.approved_id,card.primary_id,...(card.sources||[]),...(card.renders||[]).map(r=>r.asset_id)].filter(Boolean));}
export function libraryAssets(assets,cards=[]){
 const hidden=new Set(cards.flatMap(c=>[...characterAssetIds(c)]));
 const main=new Map(cards.map(c=>[c.approved_id||c.primary_id,c]).filter(([id])=>id));
 return assets.filter(a=>a.storage_status!=='trash'&&(!a.technical_kind||a.storage_status==='saved'||a.storage_status==='favorite')&&!a.hidden_example&&(!hidden.has(a.id)||main.has(a.id))).map(a=>{const c=main.get(a.id);return c?{...a,title:c.title,kind:'character',character_card_id:c.id}:a;}).sort((a,b)=>Number(b.storage_status==='favorite')-Number(a.storage_status==='favorite'));
}
