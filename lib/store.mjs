import {backfillIncidents} from './incidents.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { DEFAULT_PROMPTS, OPERATIONS } from './operations.mjs';
import {CREATIVE_SCENE_POLICY} from './creative-scene.mjs';

export const now = () => new Date().toISOString();
export const id = () => randomBytes(16).toString('hex');
export const hash = value => createHash('sha256').update(value).digest('hex');
export function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
export function passwordMatches(password, encoded) {
  const [salt, digest] = encoded.split(':');
  const candidate = scryptSync(password, salt, 64);
  return timingSafeEqual(candidate, Buffer.from(digest, 'hex'));
}
export class Store {
  constructor(directory) {
    this.directory = directory;
    mkdirSync(join(directory, 'media'), { recursive: true });
    const keyPath = join(directory, 'secret.key');
    if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32), { mode: 0o600 });
    this.key = readFileSync(keyPath);
    this.db = new DatabaseSync(join(directory, 'workshop.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', budget INTEGER, spent INTEGER NOT NULL DEFAULT 0, reserved INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, expires TEXT, created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,expires TEXT NOT NULL,budget INTEGER,used INTEGER NOT NULL DEFAULT 0,revoked INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',draft TEXT NOT NULL DEFAULT '{}',created TEXT NOT NULL,updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),kind TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',group_id TEXT NOT NULL,selected INTEGER NOT NULL DEFAULT 0,path TEXT NOT NULL,mime TEXT NOT NULL,ratio TEXT NOT NULL DEFAULT '1:1',parent_id TEXT,style TEXT NOT NULL DEFAULT '',rating INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS story_assets(story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,PRIMARY KEY(story_id,asset_id));
      CREATE TABLE IF NOT EXISTS character_cards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),story_id TEXT NOT NULL REFERENCES stories(id),title TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',style TEXT NOT NULL DEFAULT 'photographic',sources TEXT NOT NULL DEFAULT '[]',primary_id TEXT,approved_id TEXT,revision INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL,updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS connections(id TEXT PRIMARY KEY,name TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,base_url TEXT NOT NULL,protocol TEXT NOT NULL DEFAULT 'routerai',secret TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS assignments(operation TEXT PRIMARY KEY,connection_id TEXT REFERENCES connections(id),estimate INTEGER NOT NULL DEFAULT 0,parameters TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),story_id TEXT REFERENCES stories(id) ON DELETE SET NULL,operation TEXT NOT NULL,state TEXT NOT NULL,prompt TEXT NOT NULL,payload TEXT NOT NULL,connection TEXT NOT NULL,external_id TEXT,estimate INTEGER NOT NULL,cost INTEGER,cost_state TEXT NOT NULL DEFAULT 'reserved',error TEXT,asset_id TEXT,created TEXT NOT NULL,updated TEXT NOT NULL,idempotency TEXT NOT NULL,UNIQUE(user_id,idempotency));
      CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),asset_id TEXT,job_id TEXT,comment TEXT NOT NULL,shared INTEGER NOT NULL DEFAULT 0,snapshot TEXT,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS character_renders(id TEXT PRIMARY KEY,card_id TEXT NOT NULL REFERENCES character_cards(id),view TEXT NOT NULL,base_id TEXT,job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),accepted INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS incident_log(id TEXT PRIMARY KEY,source_type TEXT NOT NULL,source_id TEXT NOT NULL,user_id TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,operation TEXT NOT NULL,model_name TEXT NOT NULL,model_id TEXT NOT NULL,state TEXT NOT NULL,message TEXT NOT NULL,details TEXT NOT NULL,UNIQUE(source_type,source_id));
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deleted_materials(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,snapshot TEXT NOT NULL,deleted TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),story_id TEXT REFERENCES stories(id) ON DELETE SET NULL,source_id TEXT NOT NULL,request TEXT NOT NULL,normalized_request TEXT NOT NULL DEFAULT '',summary TEXT NOT NULL DEFAULT '',state TEXT NOT NULL,settings TEXT NOT NULL,planner_job_id TEXT,parent_id TEXT,revision INTEGER NOT NULL DEFAULT 1,reserved INTEGER NOT NULL DEFAULT 0,error TEXT,review_started TEXT,waiting_ms INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,updated TEXT NOT NULL,finished TEXT,idempotency TEXT NOT NULL,UNIQUE(user_id,idempotency));
      CREATE TABLE IF NOT EXISTS workflow_steps(id TEXT PRIMARY KEY,workflow_id TEXT NOT NULL REFERENCES workflows(id),position INTEGER NOT NULL,operation TEXT NOT NULL,title TEXT NOT NULL,instruction TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',job_id TEXT,input_id TEXT,output_id TEXT,started TEXT,finished TEXT,UNIQUE(workflow_id,position));
      INSERT OR IGNORE INTO settings VALUES('pilot_budget','null');
      INSERT OR IGNORE INTO settings VALUES('paid_enabled','false');`);
    this.transaction(()=>{
      if(!this.all('PRAGMA table_info(stories)').some(c=>c.name==='accepted_result_id')){this.db.exec('ALTER TABLE stories ADD COLUMN accepted_result_id TEXT');this.db.exec("UPDATE stories SET accepted_result_id=json_extract(draft,'$.creation_accepted_asset') WHERE json_extract(draft,'$.creation_accepted_asset') IS NOT NULL");}
      if(!this.all('PRAGMA table_info(invites)').some(c=>c.name==='access_days'))this.db.exec('ALTER TABLE invites ADD COLUMN access_days INTEGER DEFAULT 30');
      if(!this.all('PRAGMA table_info(character_cards)').some(c=>c.name==='batch'))this.db.exec("ALTER TABLE character_cards ADD COLUMN batch TEXT NOT NULL DEFAULT '{}'");
      if(!this.all('PRAGMA table_info(character_cards)').some(c=>c.name==='concept'))this.db.exec("ALTER TABLE character_cards ADD COLUMN concept TEXT NOT NULL DEFAULT '{}'");
      if(!this.all('PRAGMA table_info(character_cards)').some(c=>c.name==='variant_of'))this.db.exec('ALTER TABLE character_cards ADD COLUMN variant_of TEXT');
      this.run("UPDATE character_cards SET style='auto' WHERE style IN ('animal','fantastic')");
      const connectionColumns=this.all('PRAGMA table_info(connections)').map(c=>c.name);
      if(!this.all('PRAGMA table_info(assignments)').some(c=>c.name==='parameters'))this.db.exec("ALTER TABLE assignments ADD COLUMN parameters TEXT NOT NULL DEFAULT '{}'");
      if(connectionColumns.includes('durations')){
        const video=this.one("SELECT c.durations,c.resolution,a.parameters FROM assignments a JOIN connections c ON c.id=a.connection_id WHERE a.operation='video'");
        if(video && video.parameters==='{}')this.run("UPDATE assignments SET parameters=? WHERE operation='video'",JSON.stringify({durations:JSON.parse(video.durations),resolution:video.resolution}));
        this.db.exec('ALTER TABLE connections DROP COLUMN durations; ALTER TABLE connections DROP COLUMN resolution');
      }
      this.run("UPDATE connections SET protocol='routerai' WHERE protocol IN ('chat','router-image','router-video')");
      if(!this.all('PRAGMA table_info(connections)').some(c=>c.name==='capabilities')){
        this.db.exec("ALTER TABLE connections ADD COLUMN capabilities TEXT NOT NULL DEFAULT '[]'");
        for(const c of this.all('SELECT id FROM connections')){
          const assigned=this.all('SELECT operation FROM assignments WHERE connection_id=?',c.id);
          const caps=[...new Set(assigned.map(a=>OPERATIONS.find(o=>o.id===a.operation)?.capability).filter(Boolean))];
          this.run('UPDATE connections SET capabilities=? WHERE id=?',JSON.stringify(caps),c.id);
        }
      }
      if(!this.all('PRAGMA table_info(connections)').some(c=>c.name==='project'))this.db.exec("ALTER TABLE connections ADD COLUMN project TEXT NOT NULL DEFAULT ''");
      if(!this.all('PRAGMA table_info(assignments)').some(c=>c.name==='system_prompt')){
        this.db.exec("ALTER TABLE assignments ADD COLUMN system_prompt TEXT NOT NULL DEFAULT ''");
        for(const o of OPERATIONS)this.run('UPDATE assignments SET system_prompt=? WHERE operation=?',DEFAULT_PROMPTS[o.id]||'',o.id);
      }
      if(!this.all('PRAGMA table_info(assignments)').some(c=>c.name==='revision'))this.db.exec('ALTER TABLE assignments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
      const addDirector=this.run("INSERT OR IGNORE INTO assignments(operation,connection_id,estimate,parameters,system_prompt) VALUES('direct_fantasy',NULL,1000,'{\"feature_enabled\":true}',?)",DEFAULT_PROMPTS.direct_fantasy);
      if(addDirector.changes)this.run("UPDATE assignments SET connection_id=COALESCE((SELECT connection_id FROM assignments WHERE operation='plan_fantasy'),(SELECT connection_id FROM assignments WHERE operation='plan')),estimate=COALESCE((SELECT estimate FROM assignments WHERE operation='plan_fantasy'),1000) WHERE operation='direct_fantasy'");
      if(!this.setting('creative-brief-contract-v1')){this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation='plan' AND instr(system_prompt,'НОВАЯ ФАНТАЗИЯ V1:')=0",DEFAULT_PROMPTS.plan_creative_brief);this.set('creative-brief-contract-v1','1');}
      if(!this.setting('fantasy-photographic-2026-11-22')){
        this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation='direct_fantasy' AND instr(system_prompt,'НАСТРОЙКА ЗАМЫСЛА 2026-11-22:')=0",DEFAULT_PROMPTS.direct_fantasy.slice(DEFAULT_PROMPTS.direct_fantasy.indexOf('ФОТОГРАФИЧЕСКАЯ ФАНТАЗИЯ 2026-11-22:')));
        this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation='plan' AND instr(system_prompt,'НАСТРОЙКА ФАНТАЗИИ 2026-11-22:')=0",DEFAULT_PROMPTS.plan_creative_brief.slice(DEFAULT_PROMPTS.plan_creative_brief.indexOf('НАСТРОЙКА ФАНТАЗИИ 2026-11-22:')));
        for(const op of ['image_edit','video'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'ФОТОГРАФИЧЕСКАЯ ФАНТАЗИЯ 2026-11-22:')=0",'Для задания «Фантазия» применяется правило: '+DEFAULT_PROMPTS.fantasy_visual_policy,op);
        this.set('fantasy-photographic-2026-11-22','1');
      }
      if(!this.setting('metamorphosis-afterlife-2026-11-22')){
        for(const op of ['direct_fantasy','plan','plan_fantasy','plan_dream','prompt_video','video'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'ЗАВЕРШЕНИЕ МЕТАМОРФОЗЫ 2026-11-22:')=0",DEFAULT_PROMPTS.metamorphosis_timing_policy,op);
        for(const op of ['direct_fantasy','plan'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'ГРАНИЦЫ МИНИМАЛЬНОЙ МЕТАМОРФОЗЫ 2026-11-22:')=0",DEFAULT_PROMPTS.minimal_metamorphosis_policy,op);
        for(const op of ['plan','plan_fantasy','plan_dream'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'ПЕРЕДЕЛКА ПЛАНА 2026-11-22:')=0",DEFAULT_PROMPTS.plan_rework_policy,op);
        this.set('metamorphosis-afterlife-2026-11-22','1');
      }
      if(!this.setting('creative-scope-2026-11-22')){
        for(const [op,policy,marker] of [['direct_fantasy',DEFAULT_PROMPTS.creative_scope_policy,'ОБЛАСТЬ СОБЫТИЯ 2026-11-22:'],['plan',DEFAULT_PROMPTS.plan_scope_policy,'СОХРАНЕНИЕ ОБЛАСТИ 2026-11-22:']])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,?)=0",policy,op,marker);
        this.set('creative-scope-2026-11-22','1');
      }
      if(!this.setting('metaphor-pause-2026-11-22')){
        for(const op of ['direct_fantasy','plan'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'МЕТАФОРЫ: ВРЕМЕННАЯ ПАУЗА 2026-11-22:')=0",DEFAULT_PROMPTS.metaphor_pause_policy,op);
        this.set('metaphor-pause-2026-11-22','1');
      }
      if(!this.setting('director-logic-v2-2026-11-22')){
        const previous=this.one("SELECT system_prompt FROM assignments WHERE operation='direct_fantasy'");
        if(previous)this.set('director-prompt-before-logic-v2-2026-11-22',previous.system_prompt);
        this.run("UPDATE assignments SET system_prompt=?,revision=revision+1 WHERE operation='direct_fantasy'",DEFAULT_PROMPTS.direct_fantasy);
        this.set('director-logic-v2-2026-11-22','1');
      }
      for(const o of OPERATIONS){const added=this.run('INSERT OR IGNORE INTO assignments(operation,connection_id,estimate,parameters,system_prompt) VALUES(?,NULL,0,?,?)',o.id,'{}',DEFAULT_PROMPTS[o.id]||'');if(o.id==='plan_fantasy'&&added.changes===1)this.run("UPDATE assignments SET connection_id=COALESCE((SELECT connection_id FROM assignments WHERE operation='plan_dream'),(SELECT connection_id FROM assignments WHERE operation='plan')),estimate=COALESCE((SELECT estimate FROM assignments WHERE operation='plan_dream'),(SELECT estimate FROM assignments WHERE operation='plan'),1000),parameters=COALESCE((SELECT parameters FROM assignments WHERE operation='plan_dream'),'{}') WHERE operation='plan_fantasy'");if(o.id==='plan_dream'&&added.changes===1)this.run("UPDATE assignments SET connection_id=(SELECT connection_id FROM assignments WHERE operation='plan'),estimate=(SELECT estimate FROM assignments WHERE operation='plan'),parameters=(SELECT parameters FROM assignments WHERE operation='plan') WHERE operation='plan_dream'");if(o.id==='setting'&&added.changes===1)this.run("UPDATE assignments SET connection_id=(SELECT connection_id FROM assignments WHERE operation='image'),estimate=(SELECT estimate FROM assignments WHERE operation='image'),parameters=(SELECT parameters FROM assignments WHERE operation='image') WHERE operation='setting'");if(o.id==='plan'&&added.changes===1)this.run("UPDATE assignments SET connection_id=(SELECT connection_id FROM assignments WHERE operation='describe_image'),estimate=MAX(1000,(SELECT estimate FROM assignments WHERE operation='describe_image')) WHERE operation='plan'");}
      if(!this.setting('photographic-capture-v1-2026-12-12')){
        for(const operation of ['normalize','prompt_image','prompt_video','plan','image','video'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'ФОТОГРАФИЧЕСКАЯ СЪЁМКА 2026-12-12:')=0",DEFAULT_PROMPTS.photographic_capture_policy,operation);
        this.set('photographic-capture-v1-2026-12-12','1');
      }

      if(!this.setting('creative-scene-contract-2026-11-24')){
        for(const op of ['direct_fantasy','plan','video']){
          const row=this.one('SELECT system_prompt FROM assignments WHERE operation=?',op);
          if(row){this.set('creative-scene-before-2026-11-24-'+op,row.system_prompt);this.run('UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=?',CREATIVE_SCENE_POLICY,op);}
        }
        this.set('creative-scene-contract-2026-11-24','1');
      }
      if(!this.setting('character-description-policy-2026-11-24')){
        const previous=this.one("SELECT system_prompt FROM assignments WHERE operation='character'");
        if(previous){this.set('character-prompt-before-description-2026-11-24',previous.system_prompt);this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation='character'",readFileSync(new URL('../defaults/character-description-policy.txt',import.meta.url),'utf8'));}
        this.set('character-description-policy-2026-11-24','1');
      }
      if(!this.setting('character-view-contract-v2-2026-11-25')){
        const previous=this.one("SELECT system_prompt FROM assignments WHERE operation='character'");
        if(previous){this.set('character-prompt-before-view-contract-v2-2026-11-25',previous.system_prompt);this.run("UPDATE assignments SET system_prompt=?,revision=revision+1 WHERE operation='character'",DEFAULT_PROMPTS.character);}
        this.set('character-view-contract-v2-2026-11-25','1');
      }
      for(const [name,definition] of [['health',"TEXT NOT NULL DEFAULT '{}'"],['catalog',"TEXT NOT NULL DEFAULT '{}'"],['catalog_override',"TEXT NOT NULL DEFAULT '{}'"],['deleted_at','TEXT']])if(!this.all('PRAGMA table_info(connections)').some(c=>c.name===name))this.db.exec('ALTER TABLE connections ADD COLUMN '+name+' '+definition);
      if(!this.setting('photo-colorization-nano-2k-v1')){
        const connection=this.one("SELECT id FROM connections WHERE model='google/gemini-nano-banana-2.1' AND enabled=1 AND deleted_at IS NULL ORDER BY (id=(SELECT connection_id FROM assignments WHERE operation='image_edit')) DESC,revision DESC LIMIT 1");
        if(connection){const parameters={allowed:{image_sizes:['2K']},defaults:{image_sizes:'2K'},styles:[],request_options:{}};this.run("UPDATE assignments SET connection_id=?,estimate=10000,parameters=?,system_prompt=?,revision=revision+1 WHERE operation='image_color'",connection.id,JSON.stringify(parameters),DEFAULT_PROMPTS.image_edit);this.set('photo-colorization-nano-2k-v1','1');}
      }
      if(!this.setting('photo-detail-preservation-v1')){
        for(const operation of ['image_edit','image_restore','image_color'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'СОХРАНЕНИЕ МЕЛКИХ ДЕТАЛЕЙ:')=0",DEFAULT_PROMPTS.photo_detail_policy,operation);
        this.set('photo-detail-preservation-v1','1');
      }
      if(!this.setting('photo-full-restoration-v2')){
        this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation='image_restore' AND instr(system_prompt,'ОБРАБОТКА ФОТОГРАФИИ:')=0",DEFAULT_PROMPTS.photo_restoration_base);
        this.set('photo-full-restoration-v2','1');
      }
      if(!this.setting('photo-restoration-seedream-2k-v1')){
        const connection=this.one("SELECT id FROM connections WHERE model='bytedance-seed/seedream-5-5' AND enabled=1 AND deleted_at IS NULL ORDER BY revision DESC LIMIT 1");
        if(connection){const parameters={allowed:{image_sizes:['2K']},defaults:{image_sizes:'2K'},styles:[],request_options:{}};this.run("UPDATE assignments SET connection_id=?,estimate=10000,parameters=?,system_prompt=?,revision=revision+1 WHERE operation='image_restore'",connection.id,JSON.stringify(parameters),DEFAULT_PROMPTS.photo_restoration_base);this.set('photo-restoration-seedream-2k-v1','1');}
      }
      if(!this.setting('photo-restoration-concise-v3')){
        const previous=this.one("SELECT system_prompt FROM assignments WHERE operation='image_restore'");if(previous)this.set('photo-restoration-system-before-v3',previous.system_prompt);
        this.run("UPDATE assignments SET system_prompt=?,revision=revision+1 WHERE operation='image_restore'",DEFAULT_PROMPTS.photo_restoration_base);this.set('photo-restoration-concise-v3','1');
      }
      if(!this.setting('photo-editable-tasks-v1')){
        const tasks=JSON.parse(readFileSync(new URL('../defaults/photo-tasks.json',import.meta.url),'utf8'));
        for(const [operation,keys] of [['image_restore',['restore','enhance']],['image_color',['color']],['video',['animate']]]){
          const row=this.one('SELECT parameters,system_prompt FROM assignments WHERE operation=?',operation);if(!row)continue;
          this.set('photo-editable-before-v1-'+operation,JSON.stringify(row));const parameters=JSON.parse(row.parameters||'{}');parameters.photo_tasks={...Object.fromEntries(keys.map(key=>[key,tasks[key]])),...(parameters.photo_tasks||{})};
          this.run('UPDATE assignments SET parameters=?,revision=revision+1 WHERE operation=?',JSON.stringify(parameters),operation);
        }
        this.run("UPDATE assignments SET system_prompt=?,revision=revision+1 WHERE operation='image_restore'",DEFAULT_PROMPTS.image_restore);
        this.set('photo-editable-tasks-v1','1');
      }
      if(!this.setting('photo-separate-presets-v1')){
        const tasks=JSON.parse(readFileSync(new URL('../defaults/photo-tasks.json',import.meta.url),'utf8'));
        const base=this.one("SELECT * FROM assignments WHERE operation='image_color'");
        this.run("UPDATE assignments SET connection_id=?,estimate=?,parameters=?,system_prompt=?,revision=revision+1 WHERE operation='image_restore_color'",base?.connection_id||null,base?.estimate||0,JSON.stringify({...JSON.parse(base?.parameters||'{}'),photo_tasks:{restore_color:tasks.restore_color}}),DEFAULT_PROMPTS.image_restore_color);
        for(const op of ['image_restore','image_color'])this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation=? AND instr(system_prompt,'ГЕОМЕТРИЯ ФОТО 2026-12-12:')=0",DEFAULT_PROMPTS.photo_geometry_policy,op);
        this.run("UPDATE assignments SET system_prompt=system_prompt||char(10)||?,revision=revision+1 WHERE operation='plan' AND instr(system_prompt,'ПОСЛЕДОВАТЕЛЬНОСТЬ ФОТО 2026-12-12:')=0",DEFAULT_PROMPTS.photo_sequence_policy);
        this.set('photo-separate-presets-v1','1');
      }
      if(!this.setting('video-default-hd-v1')){
        const row=this.one("SELECT parameters FROM assignments WHERE operation='video'");
        if(row){const parameters=JSON.parse(row.parameters||'{}');if(parameters.defaults?.resolutions==='480p'&&parameters.allowed?.resolutions?.includes('1080p')){this.set('video-default-before-hd-v1',row.parameters);parameters.defaults.resolutions='1080p';this.run("UPDATE assignments SET parameters=?,revision=revision+1 WHERE operation='video'",JSON.stringify(parameters));}}
        this.set('video-default-hd-v1','1');
      }
      for(const column of ['materials','context'])if(!this.all('PRAGMA table_info(workflows)').some(c=>c.name===column))this.db.exec("ALTER TABLE workflows ADD COLUMN "+column+" TEXT NOT NULL DEFAULT '"+(column==='materials'?'[]':'{}')+"'");
      this.db.exec('PRAGMA user_version=6');
    });
  }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  one(sql, ...args) { return this.db.prepare(sql).get(...args); }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  setting(key) { return this.one('SELECT value FROM settings WHERE key=?', key)?.value; }
  pilotBudget() { const value=this.setting('pilot_budget');return value==='null'||value===''||value===undefined?null:Number(value); }
  set(key, value) { this.run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value)); }
  encrypt(value) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  decrypt(value) {
    const bytes = Buffer.from(value, 'base64'), decipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }
  owned(table, assetId, userId) {
    if (!['stories', 'assets', 'jobs'].includes(table)) throw new Error('Invalid table');
    return this.one(`SELECT * FROM ${table} WHERE id=? AND user_id=?`, assetId, userId);
  }
  close() { this.db.close(); }
}

export function fail(message, status = 400) { return Object.assign(new Error(message), { status }); }
export function units(value, nullable = false) {
  if (nullable && (value === null || value === '')) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 10000000) throw fail('Укажите бюджет от 0 до 10 000 000 единиц');
  return Math.round(number * 1000);
}
export const publicUser = u => ({ id: u.id, login: u.login, role: u.role, budget: u.budget, spent: u.spent, reserved: u.reserved, active: u.active, expires: u.expires });
