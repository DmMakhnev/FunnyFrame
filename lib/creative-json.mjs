// Recover only a redundant closing root brace followed by another object field.
// Strings and their contents are never rewritten. No missing values are invented.
export function decodeCreativeJson(text){
  const source=String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  try{return {value:JSON.parse(source),removed:0};}catch{}
  if(source.length>80000||!source.startsWith('{'))throw new Error('Invalid creative JSON');
  const stack=[],keys=new Set();let out='',removed=0;
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==='"'){
      let end=i+1,escaped=false;
      for(;end<source.length;end++){const ch=source[end];if(!escaped&&ch==='"')break;if(!escaped&&ch==='\\')escaped=true;else escaped=false;}
      if(end===source.length)throw new Error('Unclosed string');
      const token=source.slice(i,end+1);
      if(stack.length===1&&stack[0]==='{'&&/^\s*:/.test(source.slice(end+1))){const key=JSON.parse(token);if(keys.has(key))throw new Error('Duplicate root key');keys.add(key);}
      out+=token;i=end;continue;
    }
    if(c==='}'&&stack.length===1&&stack[0]==='{'&&/^\s*,\s*"(?:[^"\\]|\\.)+"\s*:/.test(source.slice(i+1))){if(++removed>3)throw new Error('Too many corrections');continue;}
    if(c==='{'||c==='[')stack.push(c);
    if(c==='}'||c===']'){if(stack.pop()!==(c==='}'?'{':'['))throw new Error('Mismatched bracket');}
    out+=c;
  }
  if(stack.length||!removed)throw new Error('Incomplete creative JSON');
  return {value:JSON.parse(out),removed};
}
