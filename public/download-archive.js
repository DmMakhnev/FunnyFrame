const params=new URLSearchParams(location.hash.slice(1)),file=params.get('file')||'',name=params.get('name')||'',link=document.querySelector('#save'),status=document.querySelector('#status');
if(file.startsWith('blob:'+location.origin+'/')&&/^FunnyFrame-(results|all-materials)\.zip$/.test(name)){
 link.href=file;link.download=name;link.hidden=false;status.textContent='Передаём готовый архив браузеру. После сохранения вернитесь в Funny Frame.';link.click();
}else status.textContent='Ссылка сохранения недоступна. Вернитесь в Funny Frame и откройте загрузку повторно.';
document.querySelector('#return').addEventListener('click',()=>{window.close();setTimeout(()=>{if(!window.closed)location.replace('/');},200);});
