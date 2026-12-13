import {photoGeometry,padPhoto,cropPhoto} from './photo-geometry.mjs';
import {recordJobIncident} from './incidents.mjs';
import {routerImageRequest,routerImageBytes,imageReferenceLimit} from './router-images.mjs';
import {sceneCharacterReferences,characterReferenceLabels} from './character-references.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { id, now, fail, units } from './store.mjs';
import { imageInfo } from './media.mjs';
import { OPERATIONS, operationById, compatible, executable, userPart, buildPrompt } from './operations.mjs';
import { policyFor,videoRequestOptions,rejectedVideoParameter,videoRejectionKey } from './model-policy.mjs';
import { decodeDictation,recognizeSpeech } from './dictation.mjs';
import { removeAudio } from './video.mjs';
import { checkBudget } from './budget.mjs';

const definitiveRejections = new Set([400,401,402,403,404,422,429]);
export { buildPrompt } from './operations.mjs';
export class Jobs {
  constructor(store, transport = fetch) { this.s = store; this.fetch = transport; this.running = new Set(); this.textInputs = new Map(); this.audioInputs=new Map(); this.dictationResults=new Map(); this.stopped = false; }
  quote(operation) {
    const row=this.s.one(`SELECT a.*,c.name,c.model,c.enabled,c.protocol,c.base_url,c.capabilities FROM assignments a JOIN connections c ON c.id=a.connection_id WHERE operation=? AND c.deleted_at IS NULL`, operation);
    return row?{...row,ready:compatible(row,operationById(operation))&&executable(row,operationById(operation))&&(operation!=='direct_fantasy'||JSON.parse(row.parameters||'{}').feature_enabled!==false)}:null;
  }
  create(user, input, idem) {
    const s = this.s;
    if (!/^[a-zA-Z0-9_-]{16,100}$/.test(idem || '')) throw fail('Не указан идентификатор запуска');
    const previous = s.one('SELECT * FROM jobs WHERE user_id=? AND idempotency=?', user.id, idem);
    if (previous) return previous;
    if (s.setting('paid_enabled') !== 'true') throw fail('Платные запуски пока выключены администратором', 409);
    const operation = ['image','image_edit'].includes(input.operation)&&['character','setting'].includes(input.kind)?input.kind:input.operation;
    const definition=operationById(operation);if(!definition)throw fail('Неизвестная операция');
    const assignment = this.quote(operation==='image_edit'?({restoration:'image_restore',colorization:'image_color',combined:'image_restore_color'}[input.processing_profile]||operation):operation);
    if (!assignment?.enabled) throw fail('Для этой операции ещё не назначена модель', 409);
    if (!assignment.ready) throw fail('Для этой операции не настроены компетенции модели или её исполнитель',409);
    const connection = s.one('SELECT * FROM connections WHERE id=?', assignment.connection_id);
    const operationSettings=JSON.parse(assignment.parameters||'{}');
    const policy=policyFor(connection,operationSettings,definition);
    const audio=operation==='stt'?decodeDictation(input):null;
    const description = operation==='stt'?'Диктовка':String(input.description || '').trim();
    const referenceFromImage=['character','setting'].includes(operation)&&Array.isArray(input.references)&&input.references.length>0;
    if ((!description&&!referenceFromImage) || description.length > 12000) throw fail('Добавьте описание или исходное изображение для референса');
    if (!s.owned('stories', input.story_id, user.id)) throw fail('История не найдена', 404);
    let references = operation==='normalize'?[]:[...new Set(input.references || [])];
    if (references.length > 6) throw fail('Можно выбрать до шести референсов');
    let referenceSelection;
    let referenceLabels=characterReferenceLabels(s,user.id,references,input.reference_labels);
    if(['image','image_edit','plan','plan_dream','plan_fantasy','direct_fantasy'].includes(operation)){
      const bodyOnly=!['image','image_edit'].includes(operation);
      const expanded=sceneCharacterReferences(s,user.id,references,referenceLabels,imageReferenceLimit(connection),{bodyOnly});references=expanded.references;referenceLabels=expanded.labels;referenceSelection=expanded.selection;
    }
    if(connection.protocol==='routerai-images'&&references.length>imageReferenceLimit(connection))throw fail('Эта модель допускает до '+imageReferenceLimit(connection)+' референсов. Уменьшите число персонажей или видов.');
    const snapshots = references.map(assetId => {
      const a = s.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)', assetId, user.id);
      if (!a || !a.mime.startsWith('image/')) throw fail('Референс недоступен');
      if (a.mime === 'image/svg+xml') throw fail('Для модели сначала загрузите PNG или JPEG. Стартовые рисунки пока доступны для просмотра.', 409);
      const label=referenceLabels?.[a.id],isSource=label?.role==='source'||(!label&&assetId===references[0]&&['image_edit','video','plan','plan_dream','plan_fantasy','direct_fantasy'].includes(operation));return { id:a.id,title:isSource?'Выбранная стартовая иллюстрация':label?.title||a.title,path:a.path,mime:a.mime,ratio:a.ratio,...(label?{label:String(label.label||'').slice(0,120),role:String(label.role||'auto').slice(0,30),...(label.character_id?{character_id:label.character_id,character_view:label.character_view}:{})}:{}) };
    });
    if(['restoration','colorization','combined'].includes(input.processing_profile)&&operation==='image_edit'){if(!policy.allowed.image_sizes.includes('2K'))throw fail('Для обработки фотографии требуется модель с разрешением 2K',409);input={...input,image_size:'2K'};}
    let ratio = input.ratio || policy.defaults.aspect_ratios || '1:1';
    const duration = Number(input.duration || policy.defaults.durations || 5);
    if (operation === 'video') {
      if (snapshots.length !== 1) throw fail('Выберите одну стартовую картинку');
      ratio = snapshots[0].ratio;
      if (!policy.allowed.aspect_ratios.includes(ratio)) throw fail('Подготовьте стартовую картинку в одном из разрешённых форматов операции: '+policy.allowed.aspect_ratios.join(', '),409);
      if (!policy.allowed.durations.includes(duration)) throw fail('Выберите длительность, разрешённую для операции анимации');
    } else if (definition.family==='image'&&!policy.allowed.aspect_ratios.includes(ratio)) throw fail('Этот формат не разрешён для выбранной операции');
    const controls={};
    for(const [field,key] of [['image_size','image_sizes'],['resolution','resolutions'],['fps','fps'],['quality','quality']]){
      const value=input[field]??policy.defaults[key];
      if(value!==undefined&&value!==null&&value!==''){
        if(definition.family!=='text'&&!(policy.allowed[key]||[]).includes(value))throw fail('Параметр не разрешён для операции: '+field);
        controls[field]=value;
      }
    }
    const kind = ['character','setting'].includes(operation)?operation:['character','setting','illustration'].includes(input.kind) ? input.kind : 'illustration';
    const existing = input.group_id ? s.one('SELECT * FROM assets WHERE group_id=? AND user_id=?', input.group_id, user.id) : null;
    if (input.group_id && !existing) throw fail('Группа вариантов не найдена');
    const additional=typeof input.custom_prompt==='string'&&input.custom_prompt.trim()?input.custom_prompt.trim().slice(0,operation==='direct_fantasy'?80000:['plan','plan_dream','plan_fantasy'].includes(operation)?40000:16000):String(input.additional_prompt||description).slice(0,operation==='direct_fantasy'?80000:['plan','plan_dream','plan_fantasy'].includes(operation)?40000:16000);
    const geometry=operation==='image_edit'&&['restoration','colorization','combined'].includes(input.processing_profile)&&snapshots[0]?photoGeometry(imageInfo(readFileSync(join(s.directory,'media',snapshots[0].path))),ratio):null;
    const payload = { ...(geometry?{photo_geometry:geometry}:{}), ...(['restoration','colorization','combined'].includes(input.processing_profile)?{processing_profile:input.processing_profile}:{}),description,additional_prompt:additional,system_prompt:assignment.system_prompt,operation_revision:assignment.revision,style:String(input.style || '').slice(0,300),ratio,duration,...controls,kind,operation_settings:operationSettings,group_id:existing?.group_id || id(),title:String(input.title || description.slice(0,60)||(['character','setting'].includes(operation)?'Референс '+(operation==='setting'?'обстановки':'персонажа'):'Изображение')),references:snapshots,...(referenceSelection?{reference_selection:referenceSelection}:{}),mode:input.mode === 'edit' ? 'edit' : 'regenerate' };
    const prompt=buildPrompt(payload);
    return s.transaction(() => {
      const u = s.one('SELECT * FROM users WHERE id=?', user.id);
      if (!u.active || u.expires && u.expires < now()) throw fail('Доступ закрыт', 403);
      if (s.one("SELECT COUNT(*) AS n FROM jobs WHERE user_id=? AND state IN ('queued','submitting','processing')", user.id).n >= 2) throw fail('Уже выполняются два задания. Дождитесь результата или остановите одно из них', 409);
      const estimate = assignment.estimate;
      const total = s.one('SELECT COALESCE(SUM(spent+reserved),0) AS n FROM users').n;
      checkBudget(s,u,total,estimate);
      const jobId = id(), time = now();
      // Keep the pre-normalization source in memory, never as a separate transcript in the journal.
      const storedPayload=operation==='normalize'?{...payload,description:'',additional_prompt:''}:payload;
      s.run(`INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, jobId,user.id,input.story_id,operation,'queued',operation==='normalize'?assignment.system_prompt:prompt,JSON.stringify(storedPayload),JSON.stringify(connection),estimate,time,time,idem);
      if(operation==='normalize')this.textInputs.set(jobId,description);
      if(audio)this.audioInputs.set(jobId,audio);
      s.run('UPDATE users SET reserved=reserved+? WHERE id=?', estimate,user.id);
      s.run('UPDATE stories SET updated=? WHERE id=?', time,input.story_id);
      return s.one('SELECT * FROM jobs WHERE id=?', jobId);
    });
  }
  recover() {
    this.s.run("UPDATE jobs SET state='unknown',error='Сервер был перезапущен до получения результата. Новый запрос не отправлен; требуется сверка с провайдером.',updated=? WHERE state='submitting'",now());
    for(const j of this.s.all("SELECT id FROM jobs WHERE state='unknown'"))recordJobIncident(this.s,j.id);
  }
  async tick() {
    if (this.stopped || this.running.size >= 2) return;
    const jobs = this.s.all(this.paused?.()?"SELECT * FROM jobs WHERE state='processing' ORDER BY updated LIMIT 20":"SELECT j.* FROM (SELECT id,ROW_NUMBER() OVER(PARTITION BY user_id ORDER BY created) turn FROM jobs WHERE state IN ('queued','processing')) ranked JOIN jobs j ON j.id=ranked.id ORDER BY ranked.turn,j.created LIMIT 100");
    const runningUsers=new Set([...this.running].map(id=>this.s.one('SELECT user_id FROM jobs WHERE id=?',id)?.user_id));
    for (const job of jobs) {
      if (this.running.size >= 2) break;
      if (this.running.has(job.id)||runningUsers.has(job.user_id)) continue;
      runningUsers.add(job.user_id);
      this.running.add(job.id);
      this.execute(job).catch(() => {}).finally(() => this.running.delete(job.id));
    }
  }
  async request(connection, path, body) {
    const timeoutMs=body ? 300000 : 60000, signal=AbortSignal.timeout(timeoutMs);
    let response;
    try { response = await this.fetch(connection.base_url + path, {
      method:body ? 'POST' : 'GET',redirect:'error',signal,
      headers:{Authorization:(connection.protocol==='yandex-responses'?'Api-Key ':'Bearer ') + this.s.decrypt(connection.secret),'Content-Type':'application/json',...(connection.protocol==='yandex-responses'&&connection.project?{'x-folder-id':connection.project}:{}),...(connection.protocol==='yandex-responses'?{'x-data-logging-enabled':'false'}:{})},
      ...(body ? {body:JSON.stringify(body)} : {})
    }); } catch(error) {
      if(signal.aborted||error.name==='TimeoutError')throw Object.assign(new Error('Время ожидания ответа истекло'),{requestTimeoutMs:timeoutMs});
      throw error;
    }
    if (!response.ok) {
      let detail='';try{const body=JSON.parse((await readLimited(response,64000)).toString('utf8'));const message=body.error?.message||body.error_message; if(typeof message==='string')detail=message.replaceAll(this.s.decrypt(connection.secret),'[ключ скрыт]').replace(/sk-[A-Za-z0-9_-]+/g,'[ключ скрыт]').slice(0,600);}catch{}
      const label=response.status===402?'Провайдер отклонил оплату: проверьте баланс и лимит API-ключа (HTTP 402)':response.status===401?'Провайдер отклонил API-ключ (HTTP 401)':response.status===403?'Нет доступа к этой операции у провайдера (HTTP 403)':'Сервис вернул HTTP '+response.status;
      throw Object.assign(new Error(label+(detail?' · '+detail:'')), { providerStatus:response.status,providerRequestId:traceId(response) });
    }
    return response;
  }
  settle(job, cost) {
    if (cost === null) return; // Unknown charges remain reserved until reconciliation.
    this.s.transaction(() => {
      const live = this.s.one('SELECT cost_state FROM jobs WHERE id=?', job.id);
      if (live.cost_state !== 'reserved') return;
      this.s.run('UPDATE users SET reserved=reserved-?,spent=spent+? WHERE id=?',job.estimate,cost,job.user_id);
      this.s.run("UPDATE jobs SET cost=?,cost_state='confirmed' WHERE id=?",cost,job.id);
      const total=this.s.one('SELECT COALESCE(SUM(spent+reserved),0) AS n FROM users').n;
      const limit=this.s.pilotBudget();if(limit!==null&&total>limit)this.s.set('paid_enabled','false');
    });
  }
  cost(response,connection) {
    if(!['RouterAI','RouterAI Images'].includes(connection?.provider))return null;
    const value = response.usage?.cost;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10000000 ? units(value) : null;
  }
  async execute(job) {
    const s = this.s, connection = JSON.parse(job.connection), payload = JSON.parse(job.payload);
    const operationSettings=payload.operation_settings||{};
    let submitted = job.state === 'processing',providerTrace={};
    try {
      if (job.state === 'queued') {
        const available = s.one('SELECT active,expires FROM users WHERE id=?',job.user_id);
        const registered=s.one('SELECT * FROM connections WHERE id=?',connection.id);
        if (s.setting('paid_enabled') !== 'true' || !available?.active || available.expires && available.expires < now() || !registered?.enabled || registered.deleted_at) {
          this.settle(job,0); s.run("UPDATE jobs SET state='failed',error='Запуск остановлен до отправки: доступ или платные операции выключены',updated=? WHERE id=?",now(),job.id); return;
        }
        const definition=operationById(job.operation),isText=definition.family==='text';
        const requestPrompt=job.operation==='normalize'?this.textInputs.get(job.id):userPart(payload);
        if(!requestPrompt){this.settle(job,0);s.run("UPDATE jobs SET state='failed',error='Черновой текст не сохранялся и недоступен после перезапуска. Можно подготовить описание заново.',updated=? WHERE id=?",now(),job.id);return;}
        if(s.run("UPDATE jobs SET state='submitting',updated=? WHERE id=? AND state='queued'",now(),job.id).changes!==1)return;
        if(job.operation==='stt'){
          const audio=this.audioInputs.get(job.id);if(!audio){this.settle(job,0);s.run("UPDATE jobs SET state='failed',error='Аудио не сохранялось. Запишите диктовку заново.',updated=? WHERE id=?",now(),job.id);return;}
          const result=await recognizeSpeech(s,this.fetch,connection,operationSettings,audio);submitted=true;
          this.dictationResults.set(job.id,result);
          s.run("UPDATE jobs SET state='completed',updated=? WHERE id=?",now(),job.id);
          s.run('UPDATE connections SET health=? WHERE id=? AND revision=?',JSON.stringify({state:'available',apiAvailable:true,scope:'recognition',message:'Реальный запрос распознавания выполнен успешно',checkedAt:now(),generationVerified:true}),connection.id,connection.revision);
          return;
        }
        const imageInputs=isText&&!['describe_image','plan','plan_dream','plan_fantasy','direct_fantasy'].includes(job.operation)?[]:payload.references;
        const content = [{type:'text',text:requestPrompt}, ...await Promise.all(imageInputs.map(async(a,index) => {const raw=readFileSync(join(s.directory,'media',a.path)),padded=index===0&&payload.photo_geometry,bytes=padded?await padPhoto(raw,s.directory,payload.photo_geometry):raw;return {type:'image_url',image_url:{url:`data:${padded?'image/png':a.mime};base64,${bytes.toString('base64')}`}};}))];
        if (job.operation === 'video') {
          const capabilities=registered.model===connection.model&&registered.protocol===connection.protocol&&registered.base_url===connection.base_url?{...connection,catalog:registered.catalog}:connection;
          const rejected=JSON.parse(s.setting(videoRejectionKey(connection))||'[]');
          const videoOptions=videoRequestOptions(capabilities,{...(operationSettings.request_options||{}),...(payload.fps?{[JSON.parse(capabilities.catalog||'{}').supported_parameters?.includes('frame_rate')?'frame_rate':'fps']:payload.fps}:{})},rejected);
          const remote = await this.request(connection,'/videos', {model:connection.model,prompt:job.prompt,duration:payload.duration,aspect_ratio:payload.ratio,resolution:payload.resolution||payload.operation_settings?.resolution||connection.resolution||'720p',...videoOptions,frame_images:[{...content[1],frame_type:'first_frame'}]});
          providerTrace={http_status:remote.status,request_id:traceId(remote)};submitted=true;
          const response=await remote.json();
          if (!/^[a-zA-Z0-9_-]{1,160}$/.test(response.id || '')) throw new Error('Сервис не вернул номер задания');
          s.run("UPDATE jobs SET state='processing',external_id=?,updated=? WHERE id=?",response.id,now(),job.id);
          return;
        }
        const messages=[...(payload.system_prompt?[{role:'system',content:payload.system_prompt}]:[]),{role:'user',content}];
        const remote = connection.protocol==='routerai-images'
          ? await this.request(connection,'/images',routerImageRequest(connection,payload,job.prompt,content))
          : connection.protocol==='yandex-responses'
          ? await this.request(connection,'/responses',{model:connection.model.startsWith('gpt://')?connection.model:'gpt://'+connection.project+'/'+connection.model,instructions:payload.system_prompt,...(operationSettings.request_options||{}),input:[{role:'user',content:content.map(c=>c.type==='text'?{type:'input_text',text:c.text}:{type:'input_image',image_url:c.image_url.url})}],store:false})
          : await this.request(connection,'/chat/completions',{model:connection.model,messages,...(definition.family==='image' ? {modalities:['image','text'],image_config:{aspect_ratio:payload.ratio,image_size:payload.image_size||operationSettings.image_size||'1K',...(payload.quality?{quality:payload.quality}:{})}} : {}),...(operationSettings.request_options||{})});
        providerTrace={http_status:remote.status,request_id:traceId(remote)};
        const response=JSON.parse((await readLimited(remote,40000000)).toString('utf8'));
        submitted = true;
        this.settle(job,this.cost(response,connection));
        if (isText) {
          const description = response.choices?.[0]?.message?.content||response.output_text||response.output?.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('\n');
          if (typeof description !== 'string' || !description.trim()) throw new Error('Модель не вернула описание');
          s.run("UPDATE jobs SET state='completed',payload=?,updated=? WHERE id=?",JSON.stringify({...payload,description:job.operation==='normalize'?description.slice(0,12000):payload.description,result:description.slice(0,['plan','direct_fantasy'].includes(job.operation)?24000:12000)}),now(),job.id);
          return;
        }
        if(connection.protocol==='routerai-images'){
          const bytes=routerImageBytes(response),info=imageInfo(bytes);await this.completeImage(job,payload,bytes,info.mime,info.ratio);return;
        }
        const images = response.choices?.[0]?.message?.images;
        if (images?.length !== 1) {
          const message=response.choices?.[0]?.message,summary={response_keys:Object.keys(response).slice(0,30),choices_count:Array.isArray(response.choices)?response.choices.length:0,image_count:Array.isArray(images)?images.length:0,finish_reason:String(response.choices?.[0]?.finish_reason||''),provider_error:String(response.error?.message||response.error_message||''),text:typeof message?.content==='string'?message.content.slice(0,1200):'',content_types:Array.isArray(message?.content)?message.content.map(x=>String(x?.type||'')).slice(0,20):[]};
          throw Object.assign(new Error('Сервис не вернул одно изображение'+(summary.provider_error?' · '+summary.provider_error:'')),{imageResponseSummary:summary});
        }
        const source = images[0]?.image_url?.url || '';
        if (!/^data:image\/(png|jpeg);base64,/.test(source)) throw new Error('Сервис вернул неподдерживаемый формат изображения. Требуется проверка результата без новой оплаты.');
        const bytes = Buffer.from(source.split(',')[1],'base64');
        const info = imageInfo(bytes);
        await this.completeImage(job,payload,bytes,info.mime,info.ratio);
      } else {
        const response = await (await this.request(connection,'/videos/' + encodeURIComponent(job.external_id))).json();
        s.set('poll-failures:'+job.id,0);
        s.run('UPDATE jobs SET error=NULL,updated=? WHERE id=?',now(),job.id);
        if (['failed','expired','cancelled'].includes(response.status)) {
          this.settle(job,this.cost(response,connection));
          s.run("UPDATE jobs SET state='failed',error='Видеосервис завершил задание без ролика. Повтор — только вручную.',updated=? WHERE id=?",now(),job.id);
        } else if (response.status === 'completed') {
          this.settle(job,this.cost(response,connection));
          const file = await this.request(connection,'/videos/' + encodeURIComponent(job.external_id) + '/content?index=0');
          let bytes = await readLimited(file,100*1024*1024);
          if (bytes.subarray(4,8).toString() !== 'ftyp') throw new Error('Сервис не вернул корректный MP4');
          if(operationSettings.remove_audio===true)bytes=await removeAudio(bytes,s.directory);
          this.complete(job,payload,bytes,'video/mp4',payload.ratio);
        }
      }
    } catch (error) {
      const rejectedParameter=job.operation==='video'&&!submitted?rejectedVideoParameter(error):null;
      if(rejectedParameter){const key=videoRejectionKey(connection),earlier=JSON.parse(s.setting(key)||'[]');s.set(key,JSON.stringify([...new Set([...earlier,rejectedParameter])]));}
      let secret='';try{secret=s.decrypt(connection.secret);}catch{}
      if(job.operation==='stt'&&error.partialText)this.dictationResults.set(job.id,error.partialText);
      const clean=value=>String(value||'').replaceAll(secret||'\u0000','[ключ скрыт]').replace(/sk-[A-Za-z0-9_-]+/g,'[ключ скрыт]').replace(/data:[^\s"']+/g,'[медиа скрыто]').slice(0,600);
      const diagnostic={...(rejectedParameter?{rejected_parameter:rejectedParameter,compatibility_updated:true}:{}),stage:job.state==='processing'?'polling':'submission',message:clean(error.message),http_status:error.providerStatus||providerTrace.http_status||null,request_id:clean(error.providerRequestId||providerTrace.request_id)||null,network_code:/^[A-Z0-9_]{1,60}$/.test(error.cause?.code||'')?error.cause.code:null};
      if(error.imageResponseSummary)diagnostic.response_summary=Object.fromEntries(Object.entries(error.imageResponseSummary).map(([key,value])=>[key,Array.isArray(value)?value.map(clean):typeof value==='string'?clean(value):value]));
      s.run('UPDATE jobs SET payload=? WHERE id=?',JSON.stringify({...payload,diagnostic}),job.id);
      if (job.state === 'processing') {
        // GET errors never cause a new POST. Polling the same task is safe.
        const failures=Number(s.setting('poll-failures:'+job.id)||0)+1;s.set('poll-failures:'+job.id,failures);
        s.run('UPDATE jobs SET state=?,error=?,updated=? WHERE id=?',failures>=12?'unknown':'processing','Не удалось проверить или скачать результат. Номер сохранён, новая генерация не запускается.',now(),job.id);
      } else if (!submitted && definitiveRejections.has(error.providerStatus)) {
        this.settle(job,0);
        s.run("UPDATE jobs SET state='failed',error=?,updated=? WHERE id=?",`${error.message}. Запрос отклонён; повтор возможен вручную.`,now(),job.id);
      } else {
        const message=error.requestTimeoutMs ? `Модель не ответила за ${Math.round(error.requestTimeoutMs/60000)} мин. Ожидание остановлено. Исход запроса и списание нужно сверить у провайдера; автоматического повтора нет.` : submitted ? 'Ответ получен, но результат не обработан. Нужна сверка, автоматического повтора нет.' : 'Исход платного запроса неизвестен. Нужна сверка с провайдером; автоматического повтора нет.';
        s.run("UPDATE jobs SET state='unknown',error=?,updated=? WHERE id=?",message+' Причина: '+diagnostic.message+(diagnostic.network_code?' · '+diagnostic.network_code:'')+(diagnostic.request_id?' · запрос '+diagnostic.request_id:''),now(),job.id);
      }
    } finally {
      if(job.operation==='normalize')this.textInputs.delete(job.id);
      this.audioInputs.delete(job.id);
      const outcome=s.one('SELECT state,error,cost,cost_state FROM jobs WHERE id=?',job.id);
      recordJobIncident(s,job.id);
      if(outcome)s.set('last-run:'+connection.id,JSON.stringify({operation:job.operation,...outcome,checkedAt:now(),elapsedMs:Math.max(0,Date.now()-Date.parse(job.created))}));
    }
  }
  async completeImage(job,payload,bytes,mime,ratio){
    if(payload.photo_geometry){bytes=await cropPhoto(bytes,this.s.directory,payload.photo_geometry);const info=imageInfo(bytes);mime=info.mime;ratio=info.ratio;}
    this.complete(job,payload,bytes,mime,ratio);
  }
  complete(job,payload,bytes,mime,ratio) {
    const s = this.s, assetId = id(), filename = assetId + (mime === 'video/mp4' ? '.mp4' : mime === 'image/png' ? '.png' : '.jpg');
    writeFileSync(join(s.directory,'media',filename),bytes,{flag:'wx'});
    s.transaction(() => {
      s.run(`INSERT INTO assets(id,user_id,kind,title,description,group_id,path,mime,ratio,parent_id,style,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,assetId,job.user_id,job.operation === 'video' ? 'animation' : payload.kind,payload.title,payload.description,payload.group_id,filename,mime,ratio,payload.references[0]?.id || null,payload.style,now());
      if (job.story_id && s.one('SELECT id FROM stories WHERE id=?',job.story_id)) {
        s.run('INSERT OR IGNORE INTO story_assets VALUES(?,?)',job.story_id,assetId);
        s.run('UPDATE stories SET updated=? WHERE id=?',now(),job.story_id);
      }
      s.run("UPDATE jobs SET state='completed',asset_id=?,error=NULL,updated=? WHERE id=?",assetId,now(),job.id);
    });
    if(mime.startsWith('video/')&&this.mediaVariants)void this.mediaVariants.get({id:assetId,mime},join(s.directory,'media',filename),'playback').catch(()=>{});
  }
}

function traceId(response){const id=response.headers.get('x-generation-id')||response.headers.get('x-request-id')||'';return /^[a-zA-Z0-9_.:-]{1,200}$/.test(id)?id:null;}

async function readLimited(response,limit) {
  const chunks=[]; let length=0;
  for await (const chunk of response.body) { length+=chunk.length; if(length>limit) throw fail('Результат слишком большой'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
