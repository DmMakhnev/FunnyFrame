import {generationParameters} from './lib/generation-parameters.mjs';
import {batchExport} from './lib/batch-export.mjs';
import {zipPlan,sendZip} from './lib/zip-stream.mjs';
import {renameMaterial,primaryResult} from './lib/material-title.mjs';
import {materialInfo} from './lib/material-info.mjs';
import {Templates} from './lib/templates.mjs';
import {MediaVariants,privateMediaHeaders} from './lib/media-variants.mjs';
import {characterDisplayAssets} from './lib/character-references.mjs';
import {PhotoBatches} from './lib/photo-batches.mjs';
import {assetDeletionPlan,deleteAssets} from './lib/asset-deletion.mjs';
import {materialStorage,setMaterialStorage,storageUsage} from './lib/material-storage.mjs';
import {clientAddress,maintenanceBlocks} from './lib/server-runtime.mjs';
import {incidentJournal} from './lib/incidents.mjs';
import {priceHint} from './lib/price-hints.mjs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, resolve } from 'node:path';
import { readFileSync, writeFileSync, existsSync, unlinkSync, statSync, createReadStream } from 'node:fs';
import { Store,id,now,hash,passwordHash,passwordMatches,fail,units,publicUser } from './lib/store.mjs';
import { Jobs, buildPrompt } from './lib/jobs.mjs';
import { imageInfo } from './lib/media.mjs';
import { OPERATIONS,CAPABILITIES,PROVIDERS,operationById,compatible,executable,modalities } from './lib/operations.mjs';
import { ModelHealth,modelOptions } from './lib/model-health.mjs';
import { policyFor,validatePolicy,PARAMETER_LABELS,videoRequestOptions } from './lib/model-policy.mjs';
import { Workflows } from './lib/workflows.mjs';
import {Characters,CHARACTER_STYLES} from './lib/characters.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg'};
const text = (value,max=12000) => String(value ?? '').trim().slice(0,max);
const loginName = value => { const v=text(value,60); if (!/^[\p{L}\p{N}_.-]{2,60}$/u.test(v)) throw fail('Имя: от 2 до 60 букв, цифр, точек, дефисов или подчёркиваний'); return v; };
const password = value => { if(typeof value !== 'string' || value.length<10 || value.length>200) throw fail('Пароль должен содержать от 10 до 200 символов'); return value; };
const userJob = j => ({id:j.id,story_id:j.story_id,operation:j.operation,state:j.state,description:JSON.parse(j.payload).description,result:JSON.parse(j.payload).result,reference_selection:JSON.parse(j.payload).reference_selection,estimate:j.estimate,cost:j.cost,cost_state:j.cost_state,error:j.error,asset_id:j.asset_id,external_id:j.external_id,created:j.created,updated:j.updated});

export function createApp({directory=process.env.WORKSHOP_DATA || join(root,'data'),transport=fetch,autoCheck=false,publicMode=process.env.WORKSHOP_PUBLIC==='1',proxyToken=process.env.WORKSHOP_PROXY_TOKEN||''}={}) {
  const s = new Store(directory), jobs = new Jobs(s,transport), health=new ModelHealth(s,transport),workflows=new Workflows(s,jobs),batches=new PhotoBatches(s,workflows),attempts = new Map();
  const maintenance=()=>existsSync(join(directory,'maintenance.flag'));
  jobs.paused=maintenance;
  const characters=new Characters(s,jobs);
  let lastAutoCheck=0;
  function autoProbe(force=false){if(autoCheck&&Date.now()-lastAutoCheck>(force?15000:300000)){lastAutoCheck=Date.now();health.checkAll().catch(()=>{});}}
  if(autoCheck)setImmediate(autoProbe);
  seed(s);
  const templates=new Templates(s);
  if(!s.setting('accepted-template-results-v1'))s.transaction(()=>{for(const t of s.all("SELECT published FROM templates WHERE published IS NOT NULL")){const aid=JSON.parse(t.published).sample?.source_id;if(!aid)continue;for(const st of s.all('SELECT DISTINCT st.id,st.user_id FROM stories st JOIN jobs j ON j.story_id=st.id AND j.user_id=st.user_id WHERE j.asset_id=? AND st.accepted_result_id IS NULL',aid))if(primaryResult(s,st.user_id,st.id)?.id===aid)s.run('UPDATE stories SET accepted_result_id=? WHERE id=?',aid,st.id);}s.set('accepted-template-results-v1','1');});
  jobs.recover();
  const timer=setInterval(()=>jobs.tick(),8000); timer.unref();
  const workflowTimer=setInterval(()=>{if(!maintenance())workflows.tick();},1500);workflowTimer.unref();
  const characterTimer=setInterval(()=>{try{if(!maintenance())characters.tick();}catch{}},1500);characterTimer.unref();
  function session(req) {
    const token = /(?:^|;\s*)workshop_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    if (!token) return null;
    return s.one(`SELECT u.* FROM users u JOIN sessions se ON se.user_id=u.id WHERE se.token=? AND se.expires>? AND u.active=1 AND (u.expires IS NULL OR u.expires>?)`,hash(token),now(),now());
  }
  function cookie(req,res,userId) {
    const token=id()+id();
    s.run('DELETE FROM sessions WHERE expires<?',now());
    s.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),userId,new Date(Date.now()+7*86400000).toISOString());
    res.setHeader('Set-Cookie',`workshop_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${process.env.WORKSHOP_HTTPS==='1' ? '; Secure' : ''}`);
  }
  const mediaVariants=new MediaVariants(s.directory);jobs.mediaVariants=mediaVariants;
  async function route(req,res) {
    const host=(req.headers.host||'').toLowerCase();
    const configuredOrigin=process.env.WORKSHOP_ORIGIN ? new URL(process.env.WORKSHOP_ORIGIN).host.toLowerCase() : null;
    if(!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) && host!==configuredOrigin)throw fail('Недопустимый адрес приложения',421);
    const url = new URL(req.url,'http://' + (req.headers.host || 'localhost'));
    const path=url.pathname;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    const layoutFrame=['/','/index.html'].includes(path)&&url.searchParams.get('embedded')==='1';
    res.setHeader('X-Frame-Options',layoutFrame?'SAMEORIGIN':'DENY');
    res.setHeader('Content-Security-Policy',`default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors ${layoutFrame?"'self'":"'none'"}; base-uri 'none'; form-action 'self'`);
    res.setHeader('Cache-Control','no-store');
    const send=(value,status=200)=>{ res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value)); };
    if (!['GET','HEAD'].includes(req.method)) {
      if (req.headers['sec-fetch-site']==='cross-site') throw fail('Запрос с другого сайта запрещён',403);
      if (req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) throw fail('Недопустимый источник запроса',403);
    }
    if (path==='/api/health') return send({ok:true,application:'creative-workshop',name:'Funny Frame',version:'0.3.1',maintenance:maintenance()});
    const user=session(req);
    if(maintenance()&&maintenanceBlocks(req.method,path)){res.setHeader('Retry-After','15');throw fail('Приложение обновляется. Материалы и очередь сохранены; повторите действие немного позже.',503);}
    if (path==='/api/session' && req.method==='GET'){if(user)autoProbe(true);return send({user:user?publicUser(user):null,setup:!publicMode&&!s.one('SELECT id FROM users LIMIT 1'),voice:'browser'});}
    if (path==='/api/setup' && req.method==='POST') {
      if(publicMode)throw fail('Создание администратора выполняется в консоли сервера',403);
      if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) throw fail('Первичная настройка доступна только на компьютере сервера',403);
      const b=await body(req), login=loginName(b.login), digest=passwordHash(password(b.password)), uid=id();
      s.transaction(()=>{ if(s.one('SELECT id FROM users LIMIT 1')) throw fail('Первичная настройка уже выполнена',409); s.run('INSERT INTO users(id,login,password,role,budget,created) VALUES(?,?,?,?,?,?)',uid,login,digest,'admin',null,now()); });
      cookie(req,res,uid); return send({ok:true});
    }
    if (path==='/api/login' && req.method==='POST') {
      const key=clientAddress(req,proxyToken), state=attempts.get(key) || {count:0,at:Date.now()};
      if(Date.now()-state.at>900000) { state.count=0; state.at=Date.now(); }
      if(state.count>=10) throw fail('Слишком много попыток. Подождите 15 минут.',429);
      state.count++;attempts.set(key,state);
      const b=await body(req), u=s.one('SELECT * FROM users WHERE login=?',text(b.login,60));
      if(!u || typeof b.password!=='string' || b.password.length>200 || !passwordMatches(b.password,u.password) || !u.active || u.expires && u.expires<now()) throw fail('Не удалось войти. Проверьте имя, пароль и срок доступа.',401);
      attempts.delete(key);cookie(req,res,u.id);return send({ok:true});
    }
    if(path==='/api/join' && req.method==='POST') {
      const b=await body(req), login=loginName(b.login), digest=passwordHash(password(b.password)), uid=id();
      s.transaction(()=>{
        const invite=s.one('SELECT * FROM invites WHERE token=?',hash(text(b.token,100)));
        if(!invite || invite.used || invite.revoked || invite.expires<now()) throw fail('Приглашение недействительно или срок истёк',403);
        const owner=invite.id===s.setting('bootstrap-owner-invite');
        if(owner&&s.one('SELECT id FROM users LIMIT 1'))throw fail('Первичная настройка уже выполнена',409);
        
        if(s.one('SELECT id FROM users WHERE login=?',login)) throw fail('Это имя уже занято',409);
        s.run('INSERT INTO users(id,login,password,role,budget,expires,created) VALUES(?,?,?,?,?,?,?)',uid,login,digest,owner?'admin':'user',invite.budget,owner||invite.access_days===null?null:new Date(Date.now()+invite.access_days*86400000).toISOString(),now());
        s.run('UPDATE invites SET used=1 WHERE id=?',invite.id);
        if(owner)s.set('bootstrap-owner-invite','');
      });cookie(req,res,uid);return send({ok:true});
    }
    if(path.startsWith('/api/') || path.startsWith('/media/')) {
      if(!user) throw fail('Войдите в мастерскую',401);
    }
    if(path==='/api/logout' && req.method==='POST') {
      const token=/workshop_session=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
      if(token)s.run('DELETE FROM sessions WHERE token=?',hash(token));
      res.setHeader('Set-Cookie','workshop_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send({ok:true});
    }
    if(path==='/api/templates' && req.method==='GET')return send(templates.list(user));
    const templateDetail=/^\/api\/templates\/([a-f0-9]{32})$/.exec(path);
    if(templateDetail&&req.method==='GET')return send(templates.detail(user,templateDetail[1]));
    const templateUse=/^\/api\/templates\/([a-f0-9]{32})\/use$/.exec(path);
    if(templateUse&&req.method==='POST'){const b=await body(req);return send(templates.use(user,templateUse[1],b.preview===true));}
    const templateMedia=/^\/api\/templates\/([a-f0-9]{32})\/(sample|before|background)$/.exec(path);
    if(templateMedia&&['GET','HEAD'].includes(req.method)){const m=templates.media(user,templateMedia[1],templateMedia[2],url.searchParams.get('version'));if(url.searchParams.has('download'))res.setHeader('Content-Disposition','attachment; filename=template-'+templateMedia[1]+extname(m.file));const kind=url.searchParams.get('view');const variant=['thumb','preview','playback','stream'].includes(kind)?await mediaVariants.get({id:templateMedia[1]+'-'+templateMedia[2],mime:m.mime},m.file,kind):m;return sendFile(req,res,variant.file,variant.mime);}
    if(path==='/api/state' && req.method==='GET') {
      const technicalIds=new Set(s.all("SELECT ws.output_id FROM workflow_steps ws JOIN workflows w ON w.id=ws.workflow_id WHERE w.user_id=? AND ws.operation='prepare_frame' AND ws.output_id IS NOT NULL",user.id).map(x=>x.output_id));
      const assets=characterDisplayAssets(s,user.id,s.all('SELECT * FROM assets WHERE user_id=? OR user_id IS NULL ORDER BY created DESC',user.id)).map(a=>({...a,hidden_example:a.user_id===null&&s.setting('hidden-example:'+user.id+':'+a.id)==='true',file_size:existsSync(join(s.directory,'media',a.path))?statSync(join(s.directory,'media',a.path)).size:null,path:undefined,url:'/media/'+a.id}));
      const links=s.all('SELECT sa.* FROM story_assets sa JOIN stories st ON st.id=sa.story_id WHERE st.user_id=?',user.id);
      const quotes=Object.fromEntries(OPERATIONS.map(def=>{const q=jobs.quote(def.id),c=q?s.one('SELECT * FROM connections WHERE id=?',q.connection_id):null,policy=c?policyFor(c,JSON.parse(q.parameters||'{}'),def):null;return [def.id,q?.enabled?{estimate:q.estimate,durations:policy.allowed.durations||[],policy,ready:q.ready,model_name:q.name,price_hint:['direct_fantasy','plan','image_edit','video'].includes(def.id)?priceHint(s,user.id,def.id,q,policy):undefined}:null];}));
      const storedAssets=materialStorage(s,user.id,assets),limit=Number(s.setting('storage-limit:'+user.id))||null;
      return send({templates:templates.list({...user,role:'user'}),photo_batches:batches.list(user),storage:storageUsage(storedAssets,user.id,limit),deleted_assets:s.all('SELECT snapshot FROM deleted_materials WHERE user_id=?',user.id).map(r=>JSON.parse(r.snapshot)),work_dismissals:JSON.parse(s.setting('work-tabs:'+user.id)||'{}'),character_styles:CHARACTER_STYLES,characters:characters.list(user),incidents:incidentJournal(s,user.id).slice(0,20),workflows:workflows.list(user.id),user:publicUser(user),stories:s.all(`SELECT stories.*, (SELECT json_object('id',id,'story_id',story_id,'operation',operation,'state',state,'asset_id',asset_id,'created',created,'updated',updated) FROM jobs WHERE jobs.story_id=stories.id AND jobs.user_id=stories.user_id AND jobs.operation IN ('image','image_edit','video','character','setting') ORDER BY jobs.created DESC LIMIT 1) AS latest_media_job, (SELECT asset_id FROM jobs WHERE jobs.story_id=stories.id AND jobs.user_id=stories.user_id AND jobs.state='completed' AND jobs.asset_id IS NOT NULL ORDER BY jobs.created DESC LIMIT 1) AS result_id FROM stories WHERE user_id=? ORDER BY updated DESC`,user.id).map(x=>({...x,draft:JSON.parse(x.draft),latest_media_job:JSON.parse(x.latest_media_job||'null')})),assets:storedAssets.map(a=>({...a,technical_kind:technicalIds.has(a.id)?'animation_frame':undefined})),links,jobs:s.all('SELECT * FROM jobs WHERE user_id=? ORDER BY created DESC LIMIT 200',user.id).map(userJob),quotes,paid_enabled:s.setting('paid_enabled')==='true'});
    }
    if(path==='/api/assets/storage'&&req.method==='POST'){const b=await body(req);return send(setMaterialStorage(s,user,b.ids,b.status));}
    if(path==='/api/work-tabs/dismiss'&&req.method==='POST'){
      const b=await body(req),key=text(b.id,100),token=text(b.token,2000);
      const match=/^(workflow|character|job):([a-f0-9]{32})$/.exec(key);
      if(!match||!token)throw fail('Не удалось определить работу');
      const table=({workflow:'workflows',character:'character_cards',job:'jobs'})[match[1]];
      if(!s.owned(table,match[2],user.id))throw fail('Работа недоступна',404);
      const settingsKey='work-tabs:'+user.id;
      const closed=JSON.parse(s.setting(settingsKey)||'{}');closed[key]=token;
      s.set(settingsKey,JSON.stringify(closed));return send({ok:true});
    }
    if(path==='/api/characters'&&req.method==='POST')return send(characters.create(user,await body(req)));
    const characterMatch=/^\/api\/characters\/([a-f0-9]{32})(?:\/(generate|accept|prepare|stop|remove|normalize-description|generate-description|stop-description|apply-change))?$/.exec(path);
    if(characterMatch){const [,cid,action]=characterMatch;if(req.method==='PATCH'&&!action)return send(characters.update(user,cid,await body(req)));if(req.method==='POST'&&action==='apply-change')return send(characters.applyChange(user,cid,await body(req)));if(req.method==='POST'&&action==='generate')return send(characters.generate(user,cid,await body(req),req.headers['idempotency-key']),202);if(req.method==='POST'&&action==='accept')return send(characters.accept(user,cid,await body(req)));if(req.method==='POST'&&action==='prepare')return send(characters.prepare(user,cid,await body(req),req.headers['idempotency-key']),202);if(req.method==='POST'&&action==='stop')return send(characters.stop(user,cid));if(req.method==='POST'&&action==='normalize-description')return send(characters.normalizeConcept(user,cid,await body(req),req.headers['idempotency-key']),202);if(req.method==='POST'&&action==='generate-description')return send(characters.launchConcept(user,cid,await body(req),req.headers['idempotency-key']),202);if(req.method==='POST'&&action==='stop-description')return send(characters.stopConcept(user,cid));if(req.method==='POST'&&action==='remove'){const b=await body(req);if(b.confirm!==true)throw fail('Подтвердите удаление',409);return send(characters.remove(user,cid,b));}}
    const detailMatch=/^\/api\/job-detail\/([a-f0-9]{32})$/.exec(path);
    if(detailMatch && req.method==='GET'){
      const j=s.owned('jobs',detailMatch[1],user.id);if(!j)throw fail('Задание не найдено',404);
      const p=JSON.parse(j.payload),connection=JSON.parse(j.connection);return send({model:connection.model,model_name:connection.name,operation:j.operation,processing_profile:p.processing_profile,references:p.references.map(a=>a.id),duration:p.duration,style:p.style,ratio:p.ratio,image_size:p.image_size,resolution:p.resolution,description:p.description,additional_prompt:p.additional_prompt,prompt:j.prompt});
    }
    if(path==='/api/prompt-preview' && req.method==='POST'){
      const b=await body(req),refs=(Array.isArray(b.references)?b.references:[]).slice(0,6).map(aid=>s.one('SELECT title FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',aid,user.id)).filter(Boolean);
      const operation=b.operation==='video'?'video':['character','setting'].includes(b.operation)?b.operation:['character','setting'].includes(b.kind)?b.kind:b.editing?'image_edit':'image';
      const system_prompt=s.one('SELECT system_prompt FROM assignments WHERE operation=?',operation)?.system_prompt||'';
      const payload={description:text(b.description),additional_prompt:text(b.custom_prompt||b.additional_prompt||b.description,16000),system_prompt,style:text(b.style,300),kind:b.kind,references:refs.map((r,i)=>({title:i===0&&['image_edit','video'].includes(operation)?'Выбранная стартовая иллюстрация':r.title}))};
      return send({prompt:buildPrompt(payload),system_prompt,additional_prompt:payload.additional_prompt});
    }
    if(path==='/api/stories' && req.method==='POST') {
      const b=await body(req), sid=id(),time=now();
      s.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',sid,user.id,text(b.title,120)||'Новая история',time,time);return send({id:sid});
    }
    const acceptStory=/^\/api\/stories\/([a-f0-9]{32})\/accept$/.exec(path);
    if(acceptStory&&req.method==='POST'){
      const story=s.owned('stories',acceptStory[1],user.id);if(!story)throw fail('Работа не найдена',404);const b=await body(req),result=primaryResult(s,user.id,story.id);
      if(!result||result.id!==b.asset_id)throw fail('Результат изменился. Откройте работу заново.',409);
      if(s.one("SELECT id FROM workflows WHERE story_id=? AND user_id=? AND state NOT IN ('completed','cancelled','superseded')",story.id,user.id))throw fail('Примите результат в плане обработки',409);
      const draft={...JSON.parse(story.draft),creation_phase:'accepted',creation_accepted_asset:result.id};s.run('UPDATE stories SET accepted_result_id=?,draft=?,updated=? WHERE id=?',result.id,JSON.stringify(draft),now(),story.id);return send({ok:true});
    }
    const storyMatch=/^\/api\/stories\/([a-f0-9]{32})$/.exec(path);
    if(storyMatch) {
      const story=s.owned('stories',storyMatch[1],user.id);if(!story)throw fail('История не найдена',404);
      if(req.method==='GET')return send({story:{...story,draft:JSON.parse(story.draft)},jobs:s.all('SELECT * FROM jobs WHERE story_id=? AND user_id=? ORDER BY created DESC',story.id,user.id).map(userJob)});
      if(req.method==='PATCH') {
        const b=await body(req);const draft=b.draft ? JSON.stringify(cleanDraft(b.draft)) : story.draft;
        s.transaction(()=>{
          const refs=JSON.parse(draft).references||[];
          for(const aid of refs){if(!s.one('SELECT id FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',aid,user.id))throw fail('Референс недоступен',404);s.run('INSERT OR IGNORE INTO story_assets VALUES(?,?)',story.id,aid);}
          if(b.draft?.creation_phase==='accepted'&&b.draft.creation_accepted_asset===primaryResult(s,user.id,story.id)?.id)s.run('UPDATE stories SET accepted_result_id=? WHERE id=?',b.draft.creation_accepted_asset,story.id);
          s.run('UPDATE stories SET title=?,note=?,draft=?,updated=? WHERE id=?',b.title===undefined?story.title:text(b.title,120)||'Без названия',b.note===undefined?story.note:text(b.note,1000),draft,now(),story.id);if(b.title!==undefined){const result=primaryResult(s,user.id,story.id);if(result?.user_id===user.id)renameMaterial(s,user.id,result.id,text(b.title,120)||'Без названия');}
        });return send({ok:true});
      }
      if(req.method==='DELETE') {if(s.one("SELECT id FROM jobs WHERE story_id=? AND state IN ('queued','submitting','processing','unknown')",story.id))throw fail('Сначала завершите обработку или сверьте её результат',409);if(s.one('SELECT id FROM character_cards WHERE story_id=?',story.id))throw fail('Эта история хранит карточку персонажа и её варианты.',409);if(s.one("SELECT id FROM workflows WHERE story_id=? AND state IN ('directing','brief_review','planning','ready','running','plan_review','step_review','unknown')",story.id))throw fail('Сначала завершите или остановите обработку этой истории',409);s.run('DELETE FROM stories WHERE id=?',story.id);return send({ok:true});}
    }
    if(path==='/api/upload' && req.method==='POST') {
      const b=await body(req,22*1024*1024);
      if(typeof b.data!=='string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.data))throw fail('Некорректный файл');
      const bytes=Buffer.from(b.data,'base64'),info=imageInfo(bytes),aid=id(),file=aid+(info.mime==='image/png'?'.png':'.jpg');
      if(b.source_size!==undefined&&(!Number.isSafeInteger(b.source_size)||b.source_size!==bytes.length))throw fail('Размер переданного файла отличается от исходного. Повторите загрузку; файл не сохранён.');
      if(b.source_sha256!==undefined&&(typeof b.source_sha256!=='string'||b.source_sha256!==hash(bytes)))throw fail('Переданный файл отличается от исходного. Повторите загрузку; файл не сохранён.');
      const parent=b.parent_id?s.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',text(b.parent_id,100),user.id):null;
      if(b.parent_id&&!parent)throw fail('Исходное изображение недоступно',404);
      if(b.story_id && !s.owned('stories',b.story_id,user.id))throw fail('История не найдена',404);
      writeFileSync(join(s.directory,'media',file),bytes,{flag:'wx'});
      s.transaction(()=>{s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,parent_id,created) VALUES(?,?,?,?,?,?,?,?,?,?)',aid,user.id,['character','setting'].includes(b.kind)?b.kind:'illustration',text(b.title,100)||'Загруженное изображение',parent?.user_id===user.id?parent.group_id:aid,file,info.mime,info.ratio,parent?.id||null,now());if(b.story_id){s.run('INSERT INTO story_assets VALUES(?,?)',b.story_id,aid);s.run('UPDATE stories SET updated=? WHERE id=?',now(),b.story_id);}});
      return send({id:aid,ratio:info.ratio,file_size:bytes.length,width:info.width,height:info.height,source_preserved:b.source_size!==undefined&&b.source_sha256!==undefined});
    }
    if(path==='/api/assets/delete-many'&&req.method==='POST'){const b=await body(req);return send(b.confirm===true?deleteAssets(s,workflows,user,b.ids,{trashOnly:b.trash_only===true}):assetDeletionPlan(s,workflows,user,b.ids));}
    const hideExample=/^\/api\/assets\/(seed-[a-z-]+)\/hide$/.exec(path);
    if(hideExample&&req.method==='POST'){const a=s.one('SELECT id FROM assets WHERE id=? AND user_id IS NULL',hideExample[1]);if(!a)throw fail('Пример не найден',404);s.set('hidden-example:'+user.id+':'+a.id,'true');return send({ok:true});}
    const infoMatch=/^\/api\/assets\/([a-f0-9]{32}|seed-[a-z-]+)\/info$/.exec(path);
    if(infoMatch&&req.method==='GET')return send(await materialInfo(s,user,infoMatch[1]));
    const assetMatch=/^\/api\/assets\/([a-f0-9]{32}|seed-[a-z-]+)$/.exec(path);
    if(assetMatch) {
      const a=s.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',assetMatch[1],user.id);if(!a)throw fail('Материал не найден',404);
      if(req.method==='PATCH') {
        const b=await body(req);
        if(b.story_id){if(!s.owned('stories',b.story_id,user.id))throw fail('История не найдена',404);s.run('INSERT OR IGNORE INTO story_assets VALUES(?,?)',b.story_id,a.id);s.run('UPDATE stories SET updated=? WHERE id=?',now(),b.story_id);}
        if(b.detach_story){if(!s.owned('stories',b.detach_story,user.id))throw fail('История не найдена',404);s.run('DELETE FROM story_assets WHERE story_id=? AND asset_id=?',b.detach_story,a.id);s.run('UPDATE stories SET updated=? WHERE id=?',now(),b.detach_story);}
        if(b.rating!==undefined){if(!a.user_id)throw fail('Общие примеры не оцениваются');if(![-1,0,1].includes(b.rating))throw fail('Некорректная оценка');s.run('UPDATE assets SET rating=? WHERE id=?',b.rating,a.id);}
        if(b.selected!==undefined){if(!a.user_id)throw fail('Общие примеры не изменяются');s.transaction(()=>{s.run('UPDATE assets SET selected=0 WHERE group_id=? AND user_id=?',a.group_id,user.id);s.run('UPDATE assets SET selected=1 WHERE id=?',a.id);});}
        if(b.title!==undefined || b.kind!==undefined){if(!a.user_id)throw fail('Общие примеры не изменяются');const kind=b.kind||a.kind;if(!['character','setting','illustration','animation'].includes(kind)||a.mime.startsWith('video/')&&kind!=='animation'||a.mime.startsWith('image/')&&kind==='animation')throw fail('Неподходящий тип материала');s.transaction(()=>{s.run('UPDATE assets SET kind=?,description=? WHERE id=?',kind,text(b.description??a.description),a.id);if(b.title!==undefined)renameMaterial(s,user.id,a.id,text(b.title,120)||a.title);});}
        return send({ok:true});
      }
      if(req.method==='DELETE') {
        if(!a.user_id)throw fail('Общие примеры удалять нельзя',403);
        const plan=assetDeletionPlan(s,workflows,user,[a.id]),item=plan.items[0];
        if(!item.deletable)throw fail(item.reason,409);
        if(item.dependencies.length&&url.searchParams.get('confirm')!=='1')return send({dependencies:item.dependencies},409);
        const removed=deleteAssets(s,workflows,user,[a.id]);if(removed.failed.length)throw fail(removed.failed[0].reason,409);
        return send({ok:true});
      }
    }
    if(path==='/api/photo-batches'&&req.method==='GET')return send({batches:batches.list(user)});
    if(path==='/api/photo-batches'&&req.method==='POST')return send(batches.create(user,await body(req)),201);
    const batchAction=/^\/api\/photo-batches\/([a-f0-9]{32})(?:\/(items|run|stop|approve|rotate|download-info|download))?$/.exec(path);
    if(batchAction){const bid=batchAction[1],action=batchAction[2];
      if(!action&&req.method==='GET')return send(batches.get(user,bid));
      if(action==='download-info'&&req.method==='GET')return send(batchExport(s,batches,user,bid,url.searchParams.get('contents')||'results').info);
      if(action==='download'&&req.method==='GET')return await sendZip(res,zipPlan(batchExport(s,batches,user,bid,url.searchParams.get('contents')||'results').entries),{full:url.searchParams.get('contents')==='all'});
      if(action==='rotate'&&req.method==='POST')return send(await batches.rotate(user,bid,await body(req)));
      if(action==='items'&&req.method==='POST')return send(batches.add(user,bid,await body(req)));
      if(action==='items'&&req.method==='PATCH')return send(batches.update(user,bid,await body(req)));
      if(action==='items'&&req.method==='DELETE')return send(batches.remove(user,bid,await body(req)));
      if(action==='run'&&req.method==='POST')return send(batches.launch(user,bid,await body(req)),202);
      if(action==='approve'&&req.method==='POST')return send(batches.approveReady(user,bid,await body(req)));
      if(action==='stop'&&req.method==='POST')return send(batches.stop(user,bid));
    }
    if(path==='/api/workflows'&&req.method==='POST'){const b=await body(req);return send(workflows.create(user,b,req.headers['idempotency-key']),202);}
    const workflowAction=/^\/api\/workflows\/([a-f0-9]{32})\/(approve-brief|redo-brief|approve-plan|approve-step|retry|revise|develop|cancel|settings|parameters)$/.exec(path);
    if(workflowAction&&req.method==='POST'){
      const b=await body(req),wid=workflowAction[1],action=workflowAction[2];
      if(action==='parameters'){
        const w=workflows.own(user.id,wid);if(w.revision!==b.revision)throw fail('План обновился. Повторите изменение.',409);
        const steps=workflows.steps(wid),remaining=steps.filter(s=>s.state==='waiting');if(!['plan_review','step_review'].includes(w.state)||!remaining.length)throw fail('Параметры уже выполняемого этапа менять нельзя',409);
        const video=remaining.some(s=>s.operation==='video'),generation=generationParameters(s,jobs,{entry:video?'video':'combine',source_id:w.source_id,generation:b.generation});
        const context=JSON.parse(w.context||'{}');context.generation_parameters={...context.generation_parameters,...generation};
        s.transaction(()=>{for(const step of remaining){if(step.operation==='video'&&generation.duration){const spec=JSON.parse(step.instruction);spec.duration=generation.duration;s.run('UPDATE workflow_steps SET instruction=? WHERE id=?',JSON.stringify(spec),step.id);}}s.run('UPDATE workflows SET context=?,revision=revision+1,updated=? WHERE id=?',JSON.stringify(context),now(),wid);});return send(workflows.public(workflows.own(user.id,wid)));
      }
      if(action==='approve-brief')return send(workflows.approveBrief(user,wid,b.revision));
      if(action==='redo-brief')return send(workflows.redoBrief(user,wid,b,req.headers['idempotency-key']),202);
      if(action==='approve-plan')return send(workflows.approve(user,wid,null,b.revision));
      if(action==='approve-step')return send(workflows.approve(user,wid,b.step_id,b.revision));
      if(action==='develop')return send(workflows.develop(user,wid,b,req.headers['idempotency-key']),202);
      if(action==='revise')return send(workflows.revise(user,wid,b,req.headers['idempotency-key']),202);
      if(action==='retry')return send(workflows.retry(user,wid,b,req.headers['idempotency-key']),202);
      if(action==='cancel')return send(workflows.cancel(user,wid,b.revision));
      const w=workflows.own(user.id,wid),settings={...JSON.parse(w.settings),...Object.fromEntries(['show_intermediates','approve_plan','approve_steps'].filter(k=>typeof b[k]==='boolean').map(k=>[k,b[k]]))};s.run('UPDATE workflows SET settings=? WHERE id=?',JSON.stringify(settings),wid);return send(workflows.public(workflows.own(user.id,wid)));
    }
    if(path==='/api/jobs' && req.method==='POST'){const b=await body(req);if(b.operation==='stt')throw fail('Для диктовки используется отдельная отправка аудио');const job=jobs.create(user,b,req.headers['idempotency-key']);send(userJob(job),202);setImmediate(()=>jobs.tick());return;}
    if(path==='/api/dictation' && req.method==='POST'){
      const b=await body(req,2600000),idem=req.headers['idempotency-key'];
      if(s.one('SELECT id FROM jobs WHERE user_id=? AND idempotency=?',user.id,idem||''))throw fail('Эта диктовка уже отправлена. Повторно не оплачена; запишите новую при необходимости.',409);
      const job=jobs.create(user,{...b,operation:'stt',references:[]},idem);
      jobs.running.add(job.id);
      try{await jobs.execute(job);const saved=s.one('SELECT * FROM jobs WHERE id=?',job.id);if(saved.state!=='completed'){const partial=jobs.dictationResults.get(job.id);if(partial)return send({id:job.id,text:partial,partial:true,warning:'Распознана только часть записи. Проверьте текст; оставшуюся часть можно надиктовать заново.'});throw fail(saved.error||'Распознавание не завершено',502);}return send({id:job.id,text:jobs.dictationResults.get(job.id)||'',cost_state:saved.cost_state});}
      finally{jobs.running.delete(job.id);jobs.dictationResults.delete(job.id);}
    }
    const checkJob=/^\/api\/jobs\/([a-f0-9]{32})\/check$/.exec(path);
    if(checkJob && req.method==='POST'){
      const j=s.owned('jobs',checkJob[1],user.id);if(!j||!j.external_id||j.state!=='unknown')throw fail('Нет сохранённой задачи для проверки',409);
      s.set('poll-failures:'+j.id,0);s.run("UPDATE jobs SET state='processing',error=NULL,updated=? WHERE id=?",now(),j.id);send({ok:true});setImmediate(()=>jobs.tick());return;
    }
    if(path==='/api/feedback' && req.method==='POST') {
      const b=await body(req);if(!text(b.comment,3000))throw fail('Добавьте комментарий');
      const asset=b.asset_id?s.owned('assets',b.asset_id,user.id):null;if(b.asset_id&&!asset)throw fail('Материал не найден',404);
      const job=b.job_id?s.owned('jobs',b.job_id,user.id):null;if(b.job_id&&!job)throw fail('Задание не найдено',404);
      s.run('INSERT INTO feedback VALUES(?,?,?,?,?,?,?,?)',id(),user.id,asset?.id||null,job?.id||null,text(b.comment,3000),b.shared?1:0,b.shared?JSON.stringify({description:asset?.description|| (job?JSON.parse(job.payload).description:''),title:asset?.title}):null,now());return send({ok:true});
    }
    if(path.startsWith('/api/admin')) {
      if(user.role!=='admin')throw fail('Доступ только администратору',403);
      if(path==='/api/admin/templates'&&req.method==='GET')return send(templates.list(user));
      const adminTemplate=/^\/api\/admin\/templates\/([a-f0-9]{32})$/.exec(path);
      if(adminTemplate&&req.method==='GET')return send(templates.draft(user,adminTemplate[1]));
      if(path==='/api/admin/templates/from-asset'&&req.method==='POST')return send(templates.fromAsset(user,(await body(req)).asset_id));
      if(path==='/api/admin/templates/save'&&req.method==='POST')return send(templates.save(user,await body(req)));
      if(path==='/api/admin/templates/delete'&&req.method==='POST')return send(templates.remove(user,await body(req)));
      if(path==='/api/admin/templates/save-template'&&req.method==='POST')return send(templates.saveTemplate(user,await body(req)));
      if(path==='/api/admin/templates/publish'&&req.method==='POST')return send(templates.publish(user,await body(req)));
      if(path==='/api/admin' && req.method==='GET'){autoProbe();return send({incidents:incidentJournal(s),users:s.all('SELECT * FROM users ORDER BY created').map(publicUser),invites:s.all('SELECT id,expires,budget,access_days,used,revoked,created FROM invites ORDER BY created DESC'),connections:s.all('SELECT id,name,provider,model,base_url,protocol,enabled,revision,capabilities,project,health,catalog,catalog_override FROM connections WHERE deleted_at IS NULL').map(c=>({...c,health:JSON.parse(c.health),last_run:JSON.parse(s.setting('last-run:'+c.id)||'null'),options_profile:modelOptions(c),catalog:undefined,...modalities(c)})),parameter_labels:PARAMETER_LABELS,operations:OPERATIONS,capability_labels:CAPABILITIES,providers:PROVIDERS,assignments:s.all('SELECT * FROM assignments'),pilot_budget:s.pilotBudget(),paid_enabled:s.setting('paid_enabled')==='true',jobs:s.all('SELECT j.id,u.login,j.operation,j.state,j.estimate,j.cost,j.cost_state,j.external_id,j.created FROM jobs j JOIN users u ON u.id=j.user_id ORDER BY j.created DESC LIMIT 500'),ratings:s.all('SELECT rating,COUNT(*) AS count FROM assets WHERE user_id IS NOT NULL GROUP BY rating'),feedback:s.all('SELECT f.id,u.login,f.comment,f.shared,f.snapshot,f.created FROM feedback f JOIN users u ON u.id=f.user_id ORDER BY f.created DESC')});}
      if(path==='/api/admin/invites' && req.method==='POST'){const b=await body(req),token=id()+id(),iid=id(),days=Math.min(30,Math.max(1,Number(b.days)||7)),accessDays=b.access_days===null?null:b.access_days===undefined?30:Number(b.access_days);if(accessDays!==null&&(!Number.isInteger(accessDays)||accessDays<1||accessDays>3650))throw fail('Срок доступа: от 1 до 3650 дней или без срока');s.run('INSERT INTO invites(id,token,expires,budget,used,revoked,created,access_days) VALUES(?,?,?,?,0,0,?,?)',iid,hash(token),new Date(Date.now()+days*86400000).toISOString(),units(b.budget,true),now(),accessDays);return send({token,id:iid});}
      if(path==='/api/admin/revoke' && req.method==='POST'){const b=await body(req);s.run('UPDATE invites SET revoked=1 WHERE id=?',text(b.id,32));return send({ok:true});}
      if(path==='/api/admin/user' && req.method==='POST') {
        const b=await body(req),u=s.one('SELECT * FROM users WHERE id=?',b.id);if(!u)throw fail('Участник не найден');if(u.id===user.id && b.active===false)throw fail('Нельзя закрыть собственный доступ');
        let expires=u.expires;if(b.expires!==undefined){if(b.expires&&Number.isNaN(Date.parse(b.expires)))throw fail('Некорректная дата доступа');expires=b.expires?new Date(b.expires).toISOString():null;}
        s.run('UPDATE users SET budget=?,active=?,expires=? WHERE id=?',b.budget===undefined?u.budget:units(b.budget,true),b.active===undefined?u.active:b.active?1:0,expires,u.id);
        if(b.password){s.run('UPDATE users SET password=? WHERE id=?',passwordHash(password(b.password)),u.id);s.run('DELETE FROM sessions WHERE user_id=?',u.id);}
        return send({ok:true});
      }
      if(path==='/api/admin/settings' && req.method==='POST'){const b=await body(req);const budget=units(b.pilot_budget,true);s.set('pilot_budget',budget);s.set('paid_enabled',b.paid_enabled===true);return send({ok:true});}
      if(path==='/api/admin/check-connections' && req.method==='POST'){
        const b=await body(req);if(b.ids!==undefined&&(!Array.isArray(b.ids)||b.ids.length>30||b.ids.some(x=>typeof x!=='string')))throw fail('Некорректный список моделей');
        const results=await health.checkAll(b.ids);return send({results});
      }
      if(path==='/api/admin/model-health' && req.method==='GET')return send({models:s.all('SELECT id,health,model,catalog,catalog_override FROM connections WHERE deleted_at IS NULL').map(c=>({id:c.id,health:JSON.parse(c.health),last_run:JSON.parse(s.setting('last-run:'+c.id)||'null'),options_profile:modelOptions(c)}))});
      const modelAction=/^\/api\/admin\/connections\/([a-f0-9]{32})$/.exec(path);
      if(modelAction){
        const c=s.one('SELECT * FROM connections WHERE id=? AND deleted_at IS NULL',modelAction[1]);if(!c)throw fail('Модель не найдена',404);
        if(req.method==='PATCH'){
          const b=await body(req);if(typeof b.enabled!=='boolean')throw fail('Укажите состояние подключения');
          s.run("UPDATE connections SET enabled=?,revision=revision+1,health=? WHERE id=?",b.enabled?1:0,JSON.stringify({state:b.enabled?'unknown':'disabled',message:b.enabled?'Ещё не проверено':'Модель отключена'}),c.id);
          if(b.enabled)health.check(c.id).catch(()=>{});return send({ok:true});
        }
        if(req.method==='DELETE'){
          const dependencies=s.all('SELECT operation FROM assignments WHERE connection_id=?',c.id);
          if(dependencies.length&&url.searchParams.get('confirm')!=='1')return send({dependencies:dependencies.map(a=>({operation:a.operation,name:operationById(a.operation)?.name}))},409);
          if(s.one("SELECT COUNT(*) AS n FROM jobs WHERE json_extract(connection,'$.id')=? AND state IN ('queued','submitting','processing','unknown')",c.id).n)throw fail('Сначала завершите или сверьте незавершённые задания этой модели',409);
          s.transaction(()=>{s.run("UPDATE connections SET deleted_at=?,enabled=0,secret='',revision=revision+1 WHERE id=?",now(),c.id);s.run("UPDATE jobs SET connection=json_remove(connection,'$.secret') WHERE json_extract(connection,'$.id')=? AND state IN ('completed','failed')",c.id);s.run('UPDATE assignments SET connection_id=NULL,revision=revision+1 WHERE connection_id=?',c.id);});
          return send({ok:true});
        }
      }
      if(path==='/api/admin/connection' && req.method==='POST') {
        const b=await body(req),cid=b.id||id(),old=b.id?s.one('SELECT * FROM connections WHERE id=? AND deleted_at IS NULL',b.id):null;
        if(b.id&&!old)throw fail('Подключение не найдено');
        const provider=b.provider||old?.provider||'RouterAI',profile=PROVIDERS[provider];if(!profile)throw fail('Этот провайдер пока не поддержан');const protocol=profile.protocol;
        // Exact allowlist: secrets cannot be sent to arbitrary or internal endpoints.
        const base=text(b.base_url,200).replace(/\/+$/,'');if(base!==profile.base_url)throw fail('Адрес API должен соответствовать выбранному провайдеру');
        if(!text(b.name,100)||!text(b.model,150))throw fail('Укажите название и модель');
        if(b.key && (typeof b.key!=='string'||b.key.length>500))throw fail('Некорректный ключ');
        if(old&&provider!==old.provider&&!(['RouterAI','RouterAI Images'].includes(provider)&&['RouterAI','RouterAI Images'].includes(old.provider))&&!b.key)throw fail('При смене провайдера введите его API-ключ');
        const secret=b.key?s.encrypt(b.key):old?.secret;if(!secret)throw fail('Введите API-ключ');
        const capabilities=b.capabilities??(old?JSON.parse(old.capabilities):[]);
        if(!Array.isArray(capabilities)||!capabilities.length||capabilities.some(x=>!Object.hasOwn(CAPABILITIES,x)))throw fail('Отметьте компетенции модели по её документации');
        const project=text(b.project??old?.project,100)||(/^gpt:\/\/([^/]+)\//.exec(text(b.model,150))?.[1]||'');if(provider==='Yandex AI Studio'&&!project)throw fail('Укажите каталог Yandex или полный gpt:// идентификатор модели');
        const catalog_override=b.catalog_override??(old?JSON.parse(old.catalog_override):{});
        if(!catalog_override||typeof catalog_override!=='object'||Array.isArray(catalog_override))throw fail('Возможности модели должны быть JSON-объектом');
        for(const [key,values] of Object.entries(catalog_override))if(![...Object.keys(PARAMETER_LABELS),'sizes'].includes(key)||!Array.isArray(values)||values.length>100||values.some(v=>typeof v==='number'?!Number.isFinite(v)||v<=0:typeof v!=='string'||!/^[\w.:/-]{1,32}$/.test(v)))throw fail('Некорректные варианты возможностей модели');
        s.run('INSERT INTO connections(id,name,provider,model,base_url,protocol,secret,enabled,capabilities,project) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,model=excluded.model,base_url=excluded.base_url,protocol=excluded.protocol,secret=excluded.secret,enabled=excluded.enabled,capabilities=excluded.capabilities,project=excluded.project,revision=connections.revision+1',cid,text(b.name,100),provider,text(b.model,150),base,protocol,secret,b.enabled===false?0:1,JSON.stringify([...new Set(capabilities)]),project);s.run("UPDATE connections SET catalog_override=?,health='{}',catalog='{}' WHERE id=?",JSON.stringify(catalog_override),cid);if(autoCheck&&b.enabled!==false)health.check(cid).catch(()=>{});return send({ok:true,id:cid});
      }
      if(path==='/api/admin/assignment' && req.method==='POST'){
        const b=await body(req),definition=operationById(b.operation);if(!definition)throw fail('Неизвестная операция');
        const c=b.connection_id?s.one('SELECT * FROM connections WHERE id=? AND deleted_at IS NULL',b.connection_id):null;if(b.connection_id&&!c)throw fail('Подключение не найдено');
        if(c&&!compatible(c,definition))throw fail('Выбранная модель не имеет нужной компетенции');
        const old=s.one('SELECT parameters,system_prompt,revision FROM assignments WHERE operation=?',b.operation);if(b.expected_revision!==undefined&&old.revision!==b.expected_revision)throw fail('Настройка изменена в другой вкладке. Обновите операцию перед сохранением.',409);
        let parameters=b.parameters??(old?JSON.parse(old.parameters):{});
        if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))throw fail('Некорректные параметры операции');
        const system_prompt=b.system_prompt??old?.system_prompt??'';if(typeof system_prompt!=='string'||system_prompt.length>20000)throw fail('Системный промпт: не более 20 000 символов');
        if(parameters.photo_tasks===undefined&&old)parameters={...parameters,...(JSON.parse(old.parameters||'{}').photo_tasks?{photo_tasks:JSON.parse(old.parameters).photo_tasks}:{})};
        if(parameters.photo_tasks!==undefined){const fields={image_restore_color:['restore_color'],image_restore:['restore','enhance'],image_color:['color'],video:['animate']}[b.operation];if(!fields||!parameters.photo_tasks||typeof parameters.photo_tasks!=='object'||Array.isArray(parameters.photo_tasks)||Object.keys(parameters.photo_tasks).some(key=>!fields.includes(key))||fields.some(key=>typeof parameters.photo_tasks[key]!=='string'||!parameters.photo_tasks[key].trim()||parameters.photo_tasks[key].length>12000))throw fail('Заполните задания готовых операций: от 1 до 12 000 символов каждое');}
        if(b.operation==='video'){
          const input=b.parameters??parameters;
          if(!input||typeof input!=='object'||Array.isArray(input))throw fail('Некорректные настройки операции');
          const durations=input.durations??[5,10];
          if(!Array.isArray(durations)||!durations.length||durations.length>30||durations.some(d=>!Number.isInteger(d)||d<1||d>300))throw fail('Длительности операции: целые числа от 1 до 300 секунд');
          const resolution=input.resolution??'720p';if(typeof resolution!=='string'||!/^\w[\w-]{0,23}$/.test(resolution))throw fail('Укажите разрешение в формате API, например 720p');
          parameters={...parameters,durations:[...new Set(durations)],resolution};
        }
        if(parameters.feature_enabled!==undefined&&typeof parameters.feature_enabled!=='boolean')throw fail('Переключатель модуля должен быть логическим значением');
        if(parameters.remove_audio!==undefined&&typeof parameters.remove_audio!=='boolean')throw fail('Удаление звука: логическое значение');
        if(parameters.request_options!==undefined){if(!parameters.request_options||typeof parameters.request_options!=='object'||Array.isArray(parameters.request_options))throw fail('Параметры запроса должны быть JSON-объектом');const allowed=b.operation==='stt'?['lang','profanityFilter','rawResults']:['temperature','top_p','max_tokens','max_output_tokens','thinking','reasoning','seed','negative_prompt','cfg_scale','provider',...(b.operation==='video'?['generate_audio']:[])];if(Object.keys(parameters.request_options).some(k=>!allowed.includes(k)))throw fail('В параметрах запроса есть неподдерживаемое поле');}
        if(b.operation==='video'&&parameters.request_options?.generate_audio!==undefined&&typeof parameters.request_options.generate_audio!=='boolean')throw fail('Параметр generate_audio должен быть логическим значением');
        if(c&&b.operation==='video'){const options=videoRequestOptions(c,parameters.request_options);if(parameters.request_options!==undefined||Object.keys(options).length)parameters={...parameters,request_options:options};}
        if(c)validatePolicy(c,parameters,definition);
        s.run('INSERT INTO assignments(operation,connection_id,estimate,parameters,system_prompt) VALUES(?,?,?,?,?) ON CONFLICT(operation) DO UPDATE SET connection_id=excluded.connection_id,estimate=excluded.estimate,parameters=excluded.parameters,system_prompt=excluded.system_prompt,revision=assignments.revision+1',b.operation,b.connection_id||null,units(b.estimate),JSON.stringify(parameters),system_prompt);
        return send({ok:true,assignment:s.one('SELECT * FROM assignments WHERE operation=?',b.operation)});
      }
      if(path==='/api/admin/reconcile' && req.method==='POST'){
        const b=await body(req),j=s.one('SELECT * FROM jobs WHERE id=?',b.id);if(!j)throw fail('Задание не найдено');if(['queued','submitting','processing'].includes(j.state))throw fail('Дождитесь завершения задания');if(j.cost_state!=='reserved')throw fail('Расход уже подтверждён');if(!text(b.note,1000))throw fail('Укажите основание сверки');jobs.settle(j,units(b.cost));s.set('reconcile:'+j.id,JSON.stringify({admin:user.id,note:text(b.note,1000),at:now()}));if(j.state==='unknown')s.run("UPDATE jobs SET state='failed',error='Расход сверен администратором. Новый запуск возможен только вручную.',updated=? WHERE id=?",now(),j.id);return send({ok:true});
      }
      if(path==='/api/admin/resolve' && req.method==='POST'){
        const b=await body(req),j=s.one('SELECT * FROM jobs WHERE id=?',b.id);if(!j||j.state!=='unknown'||j.cost_state!=='confirmed')throw fail('Сначала требуется сверка неизвестного расхода');if(!text(b.note,1000))throw fail('Укажите основание закрытия');s.set('resolve:'+j.id,JSON.stringify({admin:user.id,note:text(b.note,1000),at:now()}));s.run("UPDATE jobs SET state='failed',error='Задание закрыто администратором после проверки. Повтор — только вручную.',updated=? WHERE id=?",now(),j.id);return send({ok:true});
      }
      const shared=/^\/api\/admin\/shared\/([a-f0-9]{32})$/.exec(path);
      if(shared && req.method==='GET'){
        const f=s.one('SELECT * FROM feedback WHERE id=? AND shared=1',shared[1]);if(!f?.asset_id)throw fail('Материал не приложен',404);
        const a=s.one('SELECT * FROM assets WHERE id=? AND user_id=?',f.asset_id,f.user_id);if(!a)throw fail('Материал удалён',404);return sendFile(req,res,join(s.directory,'media',a.path),a.mime);
      }
    }
    const media=/^\/media\/([a-f0-9]{32}|seed-[a-z-]+)$/.exec(path);
    if(media && ['GET','HEAD'].includes(req.method)){
      const a=s.one('SELECT * FROM assets WHERE id=? AND (user_id=? OR user_id IS NULL)',media[1],user.id);if(!a)throw fail('Материал не найден',404);
      if(url.searchParams.has('download'))res.setHeader('Content-Disposition',`attachment; filename="workshop-${a.id}${extname(a.path)}"; filename*=UTF-8''${encodeURIComponent(a.title+extname(a.path))}`);
      const original=join(s.directory,'media',a.path);if(!existsSync(original))throw fail('Файл удалён',404);
      const variant=!url.searchParams.has('download')&&['thumb','preview','playback','stream'].includes(url.searchParams.get('view'))?await mediaVariants.get(a,original,url.searchParams.get('view')):{file:original,mime:a.mime};
      if(privateMediaHeaders(req,res,variant.file))return;
      return sendFile(req,res,variant.file,variant.mime);
    }
    if(path.startsWith('/api/'))throw fail('Операция не найдена',404);
    if(!['GET','HEAD'].includes(req.method))throw fail('Метод не поддерживается',405);
    const publicPath=path==='/'?'/index.html':path;
    const target=resolve(root,'public','.'+publicPath);
    if(!target.startsWith(join(root,'public')+ '\\') && !target.startsWith(join(root,'public')+'/'))throw fail('Файл не найден',404);
    if(!existsSync(target)||!statSync(target).isFile())throw fail('Файл не найден',404);
    if(!['.html'].includes(extname(target))&&privateMediaHeaders(req,res,target))return;
    return sendFile(req,res,target,types[extname(target)]||'application/octet-stream');
  }
  const server=http.createServer((req,res)=>route(req,res).catch(e=>{if(res.headersSent){res.destroy();return;}res.writeHead(e.status||500,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify({error:e.status?e.message:'Не удалось выполнить операцию. Попробуйте позже.'}));}));
  server.requestTimeout=310000;
  let closing;
  const close=()=>closing||=(async()=>{jobs.stopped=true;workflows.stopped=true;health.closed=true;clearInterval(timer);clearInterval(workflowTimer);clearInterval(characterTimer);const requestsClosed=new Promise(r=>server.close(r));server.closeIdleConnections();while(jobs.running.size||workflows.busy)await new Promise(r=>setTimeout(r,50));await requestsClosed;s.close();})();
  return {server,store:s,jobs,health,workflows,characters,close};
}
function cleanDraft(b){return {source_metadata:b.source_metadata&&{id:text(b.source_metadata.id,32),ratio:text(b.source_metadata.ratio,12),width:Number(b.source_metadata.width)||undefined,height:Number(b.source_metadata.height)||undefined,resolution:text(b.source_metadata.resolution,20)},creation_abandoned:b.creation_abandoned===true,creation_description_job:/^[a-f0-9]{32}$/.test(b.creation_description_job||'')?b.creation_description_job:undefined,creation_applied_description_job:/^[a-f0-9]{32}$/.test(b.creation_applied_description_job||'')?b.creation_applied_description_job:undefined,creation_idea_title:text(b.creation_idea_title,120),creation_accepted_asset:/^[a-f0-9]{32}$/.test(b.creation_accepted_asset||'')?b.creation_accepted_asset:undefined,creation_phase:['compose','running','accepted'].includes(b.creation_phase)?b.creation_phase:undefined,creation_job_id:/^[a-f0-9]{32}$/.test(b.creation_job_id||'')?b.creation_job_id:undefined,template_id:text(b.template_id,32),template_version:Number(b.template_version)||undefined,development_request:text(b.development_request,12000),feedback_open:b.feedback_open===true,development_open:b.development_open===true,materials:cleanMaterials(b.materials),development_materials:cleanMaterials(b.development_materials),workflow_comment:text(b.workflow_comment,12000),process_step_id:text(b.process_step_id,32),description:text(b.description),movement:text(b.movement),style:text(b.style,300),title:text(b.title,120),additional_prompt:text(b.additional_prompt,16000),image_size:text(b.image_size,20),resolution:text(b.resolution,20),quality:text(b.quality,30),fps:Number(b.fps)||undefined,target_ratio:text(b.target_ratio,12),group_id:text(b.group_id,32),editing:b.editing===true,video_intent:b.video_intent===true,assembly:b.assembly===true,parameters_explicit:b.parameters_explicit===true,example_id:['forest','fox','space'].includes(b.example_id)?b.example_id:undefined,ratio:/^\d{1,3}:\d{1,3}$/.test(b.ratio||'')?b.ratio:'1:1',duration:Number(b.duration)||5,workflow_id:/^[a-f0-9]{32}$/.test(b.workflow_id||'')?b.workflow_id:'',show_intermediates:b.show_intermediates!==false,approve_plan:b.approve_plan!==false,approve_steps:b.approve_steps!==false,mode:['image','video','photo','character','setting','process'].includes(b.mode)?b.mode:'image',references:Array.isArray(b.references)?b.references.filter(x=>typeof x==='string').slice(0,6):[]};}
async function body(req,limit=256000){let size=0;const parts=[];for await(const part of req){size+=part.length;if(size>limit)throw fail('Слишком большой запрос',413);parts.push(part);}try{return JSON.parse(Buffer.concat(parts).toString('utf8')||'{}');}catch{throw fail('Некорректный запрос');}}
function sendFile(req,res,file,mime){if(!existsSync(file))throw fail('Файл удалён',404);const size=statSync(file).size;let start=0,end=size-1;const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');if(range){start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),size-1):size-1;if(start>end||start>=size){res.writeHead(416,{'Content-Range':`bytes */${size}`});return res.end();}res.statusCode=206;res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`);}res.setHeader('Content-Type',mime);res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',end-start+1);if(req.method==='HEAD')return res.end();const stream=createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.once('close',()=>stream.destroy());stream.pipe(res);}
function seed(s){for(const [name,kind,title,description] of [['fox','character','Лисёнок Рыжик','Рыжий лисёнок с белой грудкой и любопытным взглядом.'],['girl','character','Маша','Юная путешественница с тёмными волосами и зелёным рюкзаком.'],['robot','character','Робот Бип','Небольшой дружелюбный робот с округлым корпусом.'],['forest','setting','Тихий лес','Солнечная лесная тропинка между высокими деревьями.'],['island','setting','Остров','Небольшой тропический остров в спокойном море.'],['space','setting','Космос','Далёкие планеты, звёзды и мягкие цветные туманности.']]){const file=join(root,'public','samples',name+'.png');if(!existsSync(file))continue;const target='seed-'+name+'.png';if(!existsSync(join(s.directory,'media',target)))writeFileSync(join(s.directory,'media',target),readFileSync(file));s.run('INSERT OR IGNORE INTO assets(id,user_id,kind,title,description,group_id,selected,path,mime,ratio,created) VALUES(?,NULL,?,?,?,?,1,?,?,?,?)','seed-'+name,kind,title,description,'seed-'+name,target,'image/png','1:1','2026-11-15T00:00:00.000Z');}}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){const app=createApp({autoCheck:true});const port=Number(process.env.PORT||4317),host=process.env.HOST||'127.0.0.1';app.server.listen(port,host,()=>console.log(`Мастерская: http://${host}:${port}`));for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)).catch(()=>process.exit(1)));}

function cleanMaterials(value){return Array.isArray(value)?value.slice(0,5).filter(m=>m&&typeof m.id==='string').map(m=>({id:text(m.id,50),role:['auto','character','setting','style'].includes(m.role)?m.role:'auto'})):[];}
