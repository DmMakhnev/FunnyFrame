import {resolvedWorkflow} from './workflow-lineage.js';

// Only the final requested stage is an export result; never fall back to a source
// or an intermediate image while the animation is still being prepared.
export function batchFinalResults(items,workflows){
 const seen=new Set();
 return items.flatMap((item,index)=>{
  const workflow=resolvedWorkflow(workflows.find(w=>w.id===item.workflow_id),workflows);
  const step=workflow?.steps?.filter(s=>s.operation!=='prepare_frame').at(-1);
  if(!step?.output_id||!['completed','review'].includes(step.state)||seen.has(step.output_id))return [];
  seen.add(step.output_id);return [{item_id:item.id,index:index+1,asset_id:step.output_id}];
 });
}
