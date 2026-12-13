export function continuationSource(w,draft={}){
  const images=(w?.steps||[]).filter(s=>s.output_id&&!['video','prepare_frame'].includes(s.operation));
  const choices=[w?.source_id,...images.map(s=>s.output_id)].filter(Boolean);
  const last=images.filter(s=>s.operation!=='prepare_frame').at(-1)?.output_id||w?.source_id;
  return choices.includes(draft.continuation_source)?draft.continuation_source:last;
}
