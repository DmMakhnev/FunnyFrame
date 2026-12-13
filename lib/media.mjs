import { fail } from './store.mjs';

export function imageInfo(bytes) {
  if (bytes.length > 15 * 1024 * 1024) throw fail('Изображение должно быть не больше 15 МБ', 413);
  let width, height, mime;
  if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    mime = 'image/png'; width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
  } else if (bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216) {
    mime = 'image/jpeg';
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i++] !== 255) continue;
      const marker = bytes[i++];
      if (marker === 217 || marker === 218) break;
      if (marker === 0 || marker === 255 || marker >= 208 && marker <= 215) continue;
      const length = bytes.readUInt16BE(i);
      if (length < 2 || i + length > bytes.length) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) { height = bytes.readUInt16BE(i + 3); width = bytes.readUInt16BE(i + 5); break; }
      i += length;
    }
  }
  if (!width || !height || width * height > 60000000) throw fail('Загрузите корректное изображение PNG или JPEG, до 60 мегапикселей');
  const gcd=(a,b)=>b?gcd(b,a%b):a, divisor=gcd(width,height);
  return { mime, width, height, ratio: `${width/divisor}:${height/divisor}` };
}
export function ratioNear(ratio) {
  const [w,h] = ratio.split(':').map(Number), r = w/h;
  return ['1:1','16:9','9:16','4:3','3:4'].sort((a,b) => {
    const n = v => { const [x,y]=v.split(':').map(Number); return Math.abs(Math.log(r/(x/y))); };
    return n(a)-n(b);
  })[0];
}
