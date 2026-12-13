export function sourceRatio(source){
 const width=source?.width||source?.generation?.width,height=source?.height||source?.generation?.height;
 if(width&&height){const common=['4:3','16:9','9:16','1:1','3:4','3:2','2:3','21:9'];const exact=common.find(r=>{const [w,h]=r.split(':').map(Number);return Math.abs(Math.log((width/height)/(w/h)))<.006;});if(exact)return exact;}
 return source?.ratio||'4:3';
}
export function requestedParameters(text=''){
 const out={},ratio=Array.from(text.matchAll(/\b(\d{1,2})\s*(?::|\/|на)\s*(\d{1,2})\b/gi)).at(-1);
 if(ratio)out.ratio=ratio[1]+':'+ratio[2];else if(/вертикальн/i.test(text))out.ratio='9:16';else if(/горизонтальн/i.test(text))out.ratio='16:9';else if(/квадратн/i.test(text))out.ratio='1:1';
 const duration=Array.from(text.matchAll(/(\d+)\s*(?:секунд\w*|сек\.?\b)/gi)).at(-1);if(duration)out.duration=Number(duration[1]);
 return out;
}
