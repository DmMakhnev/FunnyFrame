const context=w=>typeof w?.context==='string'?JSON.parse(w.context||'{}'):w?.context||{};
const failed=new Set(['failed','cancelled','superseded']);
const pending=new Set(['planning','directing','ready','running','brief_review','plan_review','step_review']);
function repairs(parent,child){
  if(child.parent_id!==parent.id||parent.story_id&&child.story_id&&parent.story_id!==child.story_id)return false;
  const c=context(child);
  if(c.recovery_of===parent.id)return true;
  // Legacy retries copied the unfinished suffix but did not mark their relationship.
  if(!Array.isArray(c.remaining_plan)||!Array.isArray(c.already_done)||c.previous_request!==parent.request)return false;
  const steps=(parent.steps||[]).filter(s=>s.operation!=='prepare_frame'),start=steps.findIndex(s=>s.state!=='completed');
  return start>=0&&JSON.stringify(steps.slice(start).map(s=>s.operation))===JSON.stringify(c.remaining_plan.map(s=>s.operation));
}
export function resolvedWorkflow(workflow,workflows,{includePending=true}={}){
  const seen=new Set();
  function resolve(w){
    if(!w||!failed.has(w.state)||seen.has(w.id))return w;
    seen.add(w.id);
    const children=workflows.filter(c=>repairs(w,c)).sort((a,b)=>(b.updated||b.created||'').localeCompare(a.updated||a.created||''));
    const successors=children.map(c=>resolve(c));
    // An unaccepted newer variant never displaces an already accepted result.
    return successors.find(c=>c?.state==='completed')||(includePending?successors.find(c=>pending.has(c?.state)):null)||w;
  }
  return resolve(workflow);
}
export function acceptedAlternative(workflow,workflows){
  if(!workflow?.parent_id||workflow.state==='completed')return null;
  const parent=workflows.find(w=>w.id===workflow.parent_id);if(!parent||!repairs(parent,workflow))return null;
  const accepted=resolvedWorkflow(parent,workflows,{includePending:false});
  return accepted?.state==='completed'&&accepted.id!==workflow.id?accepted:null;
}
