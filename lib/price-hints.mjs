// Historical prices are hints only. They never replace the accounting reserve.
export function priceHint(store,uid,operation,quote,policy){
  const rows=store.all(`SELECT cost,json_extract(payload,'$.duration') AS duration FROM jobs
    WHERE user_id=? AND operation=? AND state='completed' AND cost_state='confirmed'
    AND cost IS NOT NULL AND json_extract(connection,'$.id')=? AND json_extract(connection,'$.model')=?
    AND (?='' OR COALESCE(json_extract(payload,'$.resolution'),'')=?)
    AND (?='' OR COALESCE(json_extract(payload,'$.image_size'),'')=?)
    ORDER BY created DESC LIMIT 12`,uid,operation,quote.connection_id,quote.model,
    operation==='video'?policy.defaults.resolutions||'':'',operation==='video'?policy.defaults.resolutions||'':'',
    ['image','image_edit','character','setting'].includes(operation)?policy.defaults.image_sizes||'':'',
    ['image','image_edit','character','setting'].includes(operation)?policy.defaults.image_sizes||'':'');
  const values=rows.filter(r=>Number.isFinite(r.cost)&&r.cost>=0&&(operation!=='video'||r.duration>0))
    .map(r=>operation==='video'?r.cost/r.duration:r.cost).sort((a,b)=>a-b);
  const median=values.length?(values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2:null;
  if(operation==='video'){
    const seconds=policy.defaults.durations||policy.allowed.durations?.[0];
    return {per_second:median??(seconds?quote.estimate/seconds:null),basis:median!==null?'recent':'admin',samples:values.length};
  }
  return {amount:median??quote.estimate,basis:median!==null?'recent':'admin',samples:values.length};
}
