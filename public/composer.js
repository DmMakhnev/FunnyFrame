export function composer({id,label,value='',placeholder='',E,I,disabled=false,rows=2,stable=false}){
  return `<div class="composer"><label class="sr-only" for="${id}">${E(label)}</label><textarea ${disabled?'disabled':''} id="${id}" rows="${rows}" maxlength="12000" data-autogrow ${stable?'data-stable-size="true"':''} data-min-rows="${rows}" placeholder="${E(placeholder)}">${E(value)}</textarea><button ${disabled?'disabled':''} class="voice-button composer-mic" data-action="dictate" data-voice-target="${id}" aria-label="Надиктовать: ${E(label)}" title="Надиктовать">${I('mic')}</button></div>`;
}
export function growComposer(field,follow=false){
  if(!field?.matches('[data-autogrow]'))return;const css=getComputedStyle(field),line=parseFloat(css.lineHeight)||24,pad=parseFloat(css.paddingTop)+parseFloat(css.paddingBottom)+2,top=field.scrollTop;
  const rows=Math.max(1,Math.min(8,Number(field.dataset.minRows)||2)),minimum=line*rows+pad;
  if(follow)field.dataset.userSizing='true';if(field.dataset.stableSize&&!field.dataset.userSizing){field.style.height=minimum+'px';field.style.overflowY='auto';return;}
  field.style.height='auto';field.style.height=Math.min(line*8+pad,Math.max(minimum,field.value?field.scrollHeight+2:minimum))+'px';field.style.overflowY=field.scrollHeight>field.clientHeight+2?'auto':'hidden';
  if(follow&&field.dataset.followTail!=='false')field.scrollTop=field.scrollHeight;else field.scrollTop=top;
}
export function initComposers(root){
  const init=()=>root.querySelectorAll('[data-autogrow]').forEach(f=>growComposer(f));
  new MutationObserver(init).observe(root,{childList:true,subtree:true});
  root.addEventListener('input',e=>{const f=e.target;if(f.matches('[data-autogrow]')){f.dataset.followTail='true';growComposer(f,f.selectionEnd===f.value.length);}});
  root.addEventListener('scroll',e=>{const f=e.target;if(f.matches?.('[data-autogrow]')&&document.activeElement===f)f.dataset.followTail=f.scrollTop+f.clientHeight>=f.scrollHeight-20?'true':'false';},true);
  init();
}
