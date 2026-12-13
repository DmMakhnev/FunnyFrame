export function downloadLink(asset,E,{compact=true}={}){
  if(!asset?.url)return '';
  const title='Скачать: '+asset.title;
  return `<a class="material-download ${compact?'icon-button':'text-button'}" href="${E(asset.url+(asset.url.includes('?')?'&':'?')+'download=1')}" download aria-label="${E(title)}" title="${E(title)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>${compact?'':'Скачать'}</a>`;
}
