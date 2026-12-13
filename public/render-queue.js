// Keep deferred server updates until the full view can safely be repainted.
export function createRenderQueue(){
  let pending=false;
  return {
    observe(changed){pending ||= changed;},
    ready(safe){return pending&&safe;},
    painted(){pending=false;}
  };
}
