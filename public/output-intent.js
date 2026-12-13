// Explicit requested output takes precedence over the entry page's default.
export function wantsVideo(text=''){
 const s=String(text).toLowerCase();
 const positive=/(?:^|[.!?]\s*|(?:хочу|нужно|нужен|создай|создать|сделай|сделать|сгенерируй|получить)\s+)(?:(?:реалистичное|фотореалистичное|короткое|небольшое|длинное)\s+)*(?:видео|видеоролик|ролик|анимаци[яю])|(?:оживи|анимируй)(?:те)?\s/u;
 if(/(?:^|[^\p{L}])(?:без|не нужно|не хочу|не создавай)\s+(?:видео|анимации|анимацию|ролик)/u.test(s))return false;
 return positive.test(s);
}
