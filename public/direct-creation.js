const media=new Set(['image','image_edit','video','character','setting']);
export function directCreation(state,story){
 const d=story?.draft||{},jobs=(state.jobs||[]).filter(j=>j.story_id===story?.id&&media.has(j.operation)).sort((a,b)=>(b.created||'').localeCompare(a.created||''));
 const latest=jobs[0]&&(!story?.latest_media_job||jobs[0].created>=story.latest_media_job.created)?jobs[0]:story?.latest_media_job||jobs[0];
 const resultId=story?.result_id||(latest?.state==='completed'?latest.asset_id:null)||jobs.find(j=>j.state==='completed'&&j.asset_id)?.asset_id;
 const result=(state.assets||[]).find(a=>a.id===resultId),marked=story?.accepted_result_id||d.creation_accepted_asset;
 const accepted=!!resultId&&(marked===resultId||!d.creation_phase&&!d.creation_job_id);
 const running=latest&&['queued','submitting','processing'].includes(latest.state);
 const awaiting=!!resultId&&!accepted&&latest?.state==='completed'&&d.creation_phase==='running'&&(!d.creation_job_id||d.creation_job_id===latest.id);
 return {latest,result,resultId,accepted,running,awaiting};
}
