// Standalone bench. Never constructs Store/Workflows, starts workers or writes the live DB.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync,mkdirSync,openSync,closeSync,unlinkSync,renameSync,existsSync} from 'node:fs';
import {resolve,join,dirname,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {Store} from '../lib/store.mjs';
import {Jobs} from '../lib/jobs.mjs';
import {userPart,operationById,compatible,executable} from '../lib/operations.mjs';
import {creativeOptions,activeCreativeLibrary,parseCreativeBrief} from '../lib/creative-fantasy.mjs';
import {directorInput,controlledPlannerInput} from '../lib/creative-input.mjs';
import {parsePlan,normalizePlanSource} from '../lib/workflows.mjs';
import {policyFor} from '../lib/model-policy.mjs';

const digest=x=>createHash('sha256').update(typeof x==='string'||Buffer.isBuffer(x)?x:JSON.stringify(x)).digest('hex');
const read=p=>JSON.parse(readFileSync(p,'utf8'));
function save(p,v){writeFileSync(p+'.tmp',JSON.stringify(v,null,2)+'\n',{mode:0o600});renameSync(p+'.tmp',p);}
const identity=c=>({id:c.id,provider:c.provider,model:c.model,protocol:c.protocol,base_url:c.base_url,project:c.project||null});
function inside(root,path){const p=resolve(root,path),r=relative(root,p);if(r==='..'||r.startsWith('..\\')||r.startsWith('../')||isAbsolute(r))throw Error('Файл вне каталога медиа');return p;}
function options(value={}){
  const allowed=['temperature','top_p','max_tokens','max_completion_tokens','reasoning_effort','response_format','seed'];
  if(Object.keys(value).some(k=>!allowed.includes(k)))throw Error('Неодобренные параметры запроса: стенд допускает только текстовые настройки LLM');
  return value;
}
function connection(db,id,op){
  const c=db.prepare('SELECT * FROM connections WHERE id=?').get(id),def=operationById(op);
  if(!c?.enabled||c.deleted_at||!compatible(c,def)||!executable(c,def))throw Error('Подключение недоступно или несовместимо: '+id);
  if(!['routerai','chat','yandex-responses'].includes(c.protocol))throw Error('Стенд выполняет только текстовые запросы');
  return c;
}
function catalog(db){return ['image','character','setting','image_edit','video'].flatMap(op=>{
  const a=db.prepare('SELECT * FROM assignments WHERE operation=?').get(op);if(!a?.connection_id)return [];
  let c;try{c=connectionForMedia(db,a.connection_id,op);}catch{return [];}
  const p=policyFor(c,JSON.parse(a.parameters),operationById(op));return [{operation:op,durations:p.allowed.durations||[],aspect_ratios:p.allowed.aspect_ratios||[]}];
});}
function connectionForMedia(db,id,op){const c=db.prepare('SELECT * FROM connections WHERE id=?').get(id);if(!c?.enabled||c.deleted_at||!compatible(c,operationById(op))||!executable(c,operationById(op)))throw Error('Недоступно');return c;}

export function prepareBench(config,{base=process.cwd()}={}){
  const directory=resolve(base,config.data_dir||'data'),db=new DatabaseSync(join(directory,'workshop.sqlite'),{readOnly:true});
  try{
    if(!['direct_fantasy','plan'].includes(config.operation))throw Error('Допустимы только direct_fantasy и plan');
    if(!config.cases?.length||!config.models?.length||config.cases.length*config.models.length>300)throw Error('Нужно от 1 до 300 опытов');
    const op=config.operation,a=db.prepare('SELECT * FROM assignments WHERE operation=?').get(op),cat=catalog(db),durations=cat.find(x=>x.operation==='video')?.durations||[];
    const runs=[];
    for(const variant of config.models){
      const c=connection(db,variant.connection_id||a.connection_id,op),parameters=JSON.parse(a.parameters);
      const system=variant.system_prompt_file?readFileSync(resolve(base,variant.system_prompt_file),'utf8'):a.system_prompt;
      const requestOptions=options(variant.request_options??parameters.request_options??{});
      for(const item of config.cases){
        const source=db.prepare('SELECT * FROM assets WHERE id=?').get(item.source_id);
        if(!source||source.user_id!==config.user_id||!/^image\/(png|jpeg|webp)$/.test(source.mime))throw Error('Укажите собственный PNG/JPEG/WebP исходник');
        const path=inside(join(directory,'media'),source.path),image=readFileSync(path);
        const experiment={...creativeOptions({mode:'controlled_fantasy_v1',controls:item.controls,animate:item.animate!==false,duration_request:item.duration},durations),origin_id:source.id,...(item.animate!==false?{animation_mode:'from_source'}:{})};
        let library=activeCreativeLibrary(experiment.metaphors_enabled);
        if(item.categories){for(const key of item.categories)if(!Object.hasOwn(library.categories,key))throw Error('Неактивный/неизвестный справочник: '+key);library={...library,categories:Object.fromEntries(Object.entries(library.categories).filter(([key])=>item.categories.includes(key)))};}
        const request=String(item.request||'Новая фантазия');
        const brief=op==='plan'?parseCreativeBrief(JSON.stringify(read(resolve(base,item.brief_file))),{durations}):null;
        const additional=op==='plan'?controlledPlannerInput({request,experiment,brief,catalog:cat.filter(x=>!experiment.animate||x.operation==='video'),revisionContext:{experiment}}):directorInput({request,experiment,durations,library});
        const payload={description:request,additional_prompt:JSON.stringify(additional),ratio:source.ratio,duration:5,kind:'illustration',references:[{id:source.id,title:'Выбранная стартовая иллюстрация',label:'Основная картинка',role:'source'}]};
        runs.push({id:String(runs.length+1).padStart(3,'0'),case:item.name||source.id,variant:variant.name||c.name,operation:op,connection:identity(c),system_prompt:system,system_sha256:digest(system),assignment_revision:a.revision,request_options:requestOptions,user_prompt:userPart(payload),experiment,durations,catalog:cat,source:{id:source.id,path:source.path,mime:source.mime,sha256:digest(image)},library_sha256:digest(library)});
      }
    }
    return {schema_version:1,created:new Date().toISOString(),data_directory:directory,user_id:config.user_id,note:'Только постановки/планы. Медиа не генерируются. Настройки приложения не меняются.',runs};
  }finally{db.close();}
}

export function validateResult(run,text){
  if(run.operation==='direct_fantasy')return parseCreativeBrief(text,{durations:run.durations});
  const plan=normalizePlanSource(parsePlan(text),run.source?.id),expected=run.experiment.animate?'video':'image_edit';
  if(plan.steps.length!==1||plan.steps[0].operation!==expected)throw Error('План не соответствует преобразованию исходного кадра');
  if(plan.material_roles!==undefined&&(!Array.isArray(plan.material_roles)||plan.material_roles.length))throw Error('Посторонние или некорректные роли материалов');
  for(const step of plan.steps){if(step.material_ids?.length)throw Error('Посторонние материалы');if(step.duration&&!run.durations.includes(step.duration))throw Error('Недоступная длительность');}
  return plan;
}

export async function executeBench(snapshotPath,{execute=false,budget,reserve,maxRequests,transport=fetch,validate=validateResult}={}){
  if(!execute)throw Error('Платный запуск требует явного --execute');
  if(!Number.isFinite(budget)||budget<=0||!Number.isFinite(reserve)||reserve<=0||!Number.isInteger(maxRequests)||maxRequests<1)throw Error('Нужны положительные бюджет, резерв на запрос и максимум запросов');
  const manifest=read(snapshotPath),statePath=snapshotPath+'.results.json',lock=snapshotPath+'.lock',fingerprint=digest(manifest);
  const fd=openSync(lock,'wx');let db;
  try{
    const state=existsSync(statePath)?read(statePath):{snapshot_sha256:fingerprint,results:[]};
    if(state.snapshot_sha256!==fingerprint)throw Error('Снимок изменён: подготовьте отдельную серию');
    if(state.results.some(r=>['submitting','unknown'].includes(r.state)||r.cost===null))throw Error('Есть несверенный запрос; серия остановлена без повтора');
    db=new DatabaseSync(join(manifest.data_directory,'workshop.sqlite'),{readOnly:true});
    const key=readFileSync(join(manifest.data_directory,'secret.key'));
    const adapter={decrypt:value=>Store.prototype.decrypt.call({key},value)};
    const jobs=new Jobs(adapter,transport);let sent=0;
    for(const run of manifest.runs){
      if(state.results.some(r=>r.id===run.id))continue;
      if(sent>=maxRequests||state.results.reduce((n,r)=>n+r.cost,0)+reserve>budget)break;
      if(!['direct_fantasy','plan'].includes(run.operation))throw Error('Запрещённая операция');
      const c=connection(db,run.connection.id,run.operation);
      if(digest(identity(c))!==digest(run.connection))throw Error('Подключение изменилось: подготовьте новый снимок');
      const image=readFileSync(inside(join(manifest.data_directory,'media'),run.source.path));
      if(digest(image)!==run.source.sha256)throw Error('Исходник изменился');
      const content=[{type:'text',text:run.user_prompt},{type:'image_url',image_url:{url:`data:${run.source.mime};base64,${image.toString('base64')}`}}];
      const body=c.protocol==='yandex-responses'?{model:c.model.startsWith('gpt://')?c.model:'gpt://'+c.project+'/'+c.model,instructions:run.system_prompt,...options(run.request_options),input:[{role:'user',content:content.map(x=>x.type==='text'?{type:'input_text',text:x.text}:{type:'input_image',image_url:x.image_url.url})}],store:false}:{model:c.model,messages:[{role:'system',content:run.system_prompt},{role:'user',content}],...options(run.request_options)};
      const result={id:run.id,state:'submitting',created:new Date().toISOString(),cost:null};state.results.push(result);save(statePath,state);sent++;
      const started=Date.now();
      try{
        const response=await jobs.request(c,c.protocol==='yandex-responses'?'/responses':'/chat/completions',body);
        result.request_id=response.headers.get('x-request-id')||response.headers.get('x-generation-id');
        const data=await response.json();
        // Same accounting convention as Jobs; no inferred charge for providers without usage.cost.
        const cost=jobs.cost(data,c);result.cost=cost===null?null:cost/1000;
        result.usage=data.usage?{prompt_tokens:data.usage.prompt_tokens,completion_tokens:data.usage.completion_tokens}:null;
        const text=data.choices?.[0]?.message?.content||data.output_text||data.output?.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('\n');
        result.raw=typeof text==='string'?text.slice(0,24000):null;
        try{result.parsed=validate(run,result.raw);result.state='completed';}catch(error){result.state='invalid';result.error=error.message;}
      }catch(error){
        const code=error.cause?.code||error.code;
        // A failed DNS lookup cannot have submitted an HTTP request to the provider.
        const dnsFailure=['ENOTFOUND','EAI_AGAIN'].includes(code);
        result.state=dnsFailure?'not_sent':'unknown';result.cost=dnsFailure?0:null;
        result.error=dnsFailure?'Адрес провайдера не разрешён; HTTP-запрос не отправлен.':'Ответ не подтверждён. Проверьте запрос у провайдера; автоматического повтора нет.';
        result.http_status=error.providerStatus||null;result.network_code=typeof code==='string'?code.slice(0,60):null;
      }
      result.elapsed_ms=Date.now()-started;save(statePath,state);
      if(result.cost===null||['unknown','not_sent'].includes(result.state))break;
    }
    return {requests:sent,total_confirmed_cost:state.results.reduce((n,r)=>n+(r.cost||0),0),results:state.results.length,unreconciled:state.results.some(r=>r.cost===null)};
  }finally{db?.close();closeSync(fd);unlinkSync(lock);}
}

export function benchReport(snapshotPath){
  const snapshot=read(snapshotPath),state=read(snapshotPath+'.results.json');
  if(state.snapshot_sha256!==digest(snapshot))throw Error('Снимок не соответствует результатам');
  const groups={};
  for(const r of state.results){const run=snapshot.runs.find(x=>x.id===r.id),key=run.variant+' / '+run.case;
    const g=groups[key]??={attempts:0,valid:0,unknown_cost:0,cost:0,elapsed_ms:0,titles:[],mechanisms:[],techniques:[]};
    g.attempts++;g.valid+=r.state==='completed'?1:0;g.cost+=r.cost||0;g.unknown_cost+=r.cost===null?1:0;g.elapsed_ms+=r.elapsed_ms||0;
    if(r.parsed){g.titles.push(r.parsed.title||r.parsed.summary);if(r.parsed.mechanism)g.mechanisms.push(r.parsed.mechanism);g.techniques.push(...r.parsed.technique_ids||[]);}
  }
  return {groups,note:'Повторы заголовков/механизмов — сигналы для просмотра, не оценка качества. Вау-эффект и визуальную выполнимость оценивает человек.'};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [command,path,...args]=process.argv.slice(2),arg=name=>args[args.indexOf(name)+1];
    if(command==='prepare'){const p=resolve(path),out=resolve(arg('--out'));if(existsSync(out))throw Error('Снимок уже существует');mkdirSync(dirname(out),{recursive:true});save(out,prepareBench(read(p),{base:dirname(p)}));console.log('Подготовлен снимок. Запросы не отправлены.');}
    else if(command==='run')console.log(JSON.stringify(await executeBench(resolve(path),{execute:args.includes('--execute'),budget:Number(arg('--budget')),reserve:Number(arg('--reserve')),maxRequests:Number(arg('--max-requests'))}),null,2));
    else if(command==='report')console.log(JSON.stringify(benchReport(resolve(path)),null,2));
    else throw Error('prepare CONFIG --out SNAPSHOT | run SNAPSHOT --execute --budget N --reserve N --max-requests N | report SNAPSHOT');
  }catch(error){console.error(error.message);process.exitCode=1;}
}
