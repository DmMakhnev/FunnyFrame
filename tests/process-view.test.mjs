import {test} from 'node:test';
import assert from 'node:assert/strict';
import {processView} from '../public/process-view.js';
const E=s=>String(s??'').replaceAll('<','&lt;');
const asset=(id,mime='image/png')=>({id,mime,url:'/media/'+id,title:id,file_size:1048576});
const w={id:'flow',revision:3,source_id:'source',state:'step_review',request:'Обработай и оживи',summary:'Два этапа',settings:{},stats:{confirmed:1,reserved:2,processing_ms:1000,waiting_ms:0},steps:[{id:'first',operation:'image_edit',position:10,title:'Редактирование',instruction:'Исправь',state:'review',output_id:'edited',elapsed_ms:1000,cost_state:'confirmed',cost:1},{id:'second',operation:'video',position:20,title:'Анимация',instruction:'Лёгкое движение',state:'waiting'}]};
const state={assets:[asset('source'),asset('edited')],workflows:[w],quotes:{},paid_enabled:true};
const view=draft=>processView({state,draft:{workflow_id:'flow',...draft},E,I:()=>'',money:n=>String(n)});

test('recovery actions stay together and choose continue versus paid retry from the interrupted stage',()=>{
 const interrupted={...w,state:'failed',error:'Лимит',steps:w.steps.map(s=>({...s,state:'waiting',output_id:null,job_id:null}))};
 const render=flow=>processView({state:{...state,workflows:[flow]},draft:{workflow_id:'flow'},E,I:()=>'',money:String});
 let html=render(interrupted);assert.match(html,/data-action="process-retry"[^>]*>Продолжить/);
 const toolbar=html.match(/<div class="process-action-toolbar"[^>]*>(.*?)<\/div>/s)[1];for(const action of ['process-retry','process-rework','process-cancel'])assert.ok(toolbar.includes('data-action="'+action+'"'));
 interrupted.steps[0]={...interrupted.steps[0],state:'failed',job_id:'failed-job'};html=render(interrupted);assert.match(html,/data-action="process-retry"[^>]*>Продолжить/);
 assert.match(render({...interrupted,state:'unknown'}),/data-action="process-uncertain-retry"[^>]*>Продолжить/);
 assert.match(render({...interrupted,state:'cancelled'}),/data-action="process-retry"[^>]*>Продолжить/);
});

test('scene progress reports automatic reference selection without requiring manual angle choices',()=>{
 const local={...state,jobs:[{id:'limited',reference_selection:{reduced:true,used:10,available:19}}],workflows:[{...w,steps:w.steps.map((s,i)=>i? s:{...s,job_id:'limited'})}]};
 const html=processView({state:local,draft:{workflow_id:'flow'},E,I:()=>'',money:String});
 assert.match(html,/референсов: 10 из 19 \(подобраны автоматически\)/);
});
test('preview strip starts with source, swaps the main view and preserves current stage acceptance',()=>{
  const initial=view({feedback_open:true});assert.ok(initial.indexOf('data-process-preview="source"')<initial.indexOf('data-process-preview="edited"'));assert.match(initial,/Результат: Редактирование · Файл: 1 МБ/);assert.match(initial,/Принять и продолжить анимацию/);assert.match(initial,/Лёгкое движение/);assert.match(initial,/data-action="process-redo">Переделать<\/button>/);assert.doesNotMatch(initial,/рекомендуется/i);assert.match(initial,/Отредактировать результат/);assert.match(initial,/Последующие этапы, включая сценарий анимации, сохраняются/);assert.doesNotMatch(initial,/С чего начали/);
  const source=view({preview_asset:'source',preview_revision:3});assert.match(source,/Исходная фотография · Файл: 1 МБ/);assert.match(source,/data-step-id="first"/);
  const outdated=view({preview_asset:'source',preview_revision:2});assert.match(outdated,/Результат: Редактирование · Файл: 1 МБ/);
});

test('request and feedback are compact and collapsed; completed work offers scene development without a second acceptance',()=>{
  const html=view({});assert.match(html,/<details id="process-wish" class="process-wish" ><summary>Ваше пожелание/);assert.doesNotMatch(html,/id="flow-comment"|id="process-feedback"/);const feedback=view({feedback_open:true});assert.match(feedback,/id="flow-comment"/);assert.match(feedback,/data-voice-target="flow-comment"/);assert.match(feedback,/rows="2"/);assert.match(feedback,/data-autogrow/);
  const old=w.state;w.state='completed';try{const closed=view({});assert.doesNotMatch(closed,/data-action="process-done"/);assert.match(closed,/data-action="process-develop"/);assert.doesNotMatch(closed,/id="develop-comment"/);const opened=view({development_open:true});assert.match(opened,/id="develop-comment"/);assert.match(opened,/data-material-scope="development_materials"/);}finally{w.state=old;}
});

test('generated scenes without an uploaded source still show intermediate image thumbnails',()=>{
 const original=w.source_id;w.source_id='';try{const html=view({});assert.match(html,/data-process-preview="edited"/);assert.doesNotMatch(html,/data-process-preview="source"/);}finally{w.source_id=original;}
});

test('text-only entry offers dictation and an enabled planner before the optional image',()=>{
 const html=processView({state:{...state,quotes:{plan:{ready:true}}},draft:{description:'Создай персонажа',references:[]},E,I:()=>'',money:String});
 assert.ok(html.indexOf('id="description"')<html.indexOf('data-action="process-choose"'));
 assert.match(html,/data-voice-target="description"/);
 assert.match(html,/Картинку добавлять необязательно/);
 assert.doesNotMatch(html, /data-action="process-plan" disabled/);
});

test('dream mode is optional, paid, requires a source and never offers chained experiments',()=>{
 const initial=processView({state:{...state,quotes:{plan:{ready:true},plan_dream:{ready:true}}},draft:{description:'',references:[],dream_open:true},E,I:()=>'',money:String});
 assert.match(initial,/data-action="process-dream-plan" disabled/);assert.match(initial,/результат может быть неожиданным/);assert.match(initial,/Пожелание для сна/);
 const old=w.state,context=w.context;w.state='completed';w.context={experiment:{mode:'dream',intensity:'gentle'}};
 try{const html=view({});assert.doesNotMatch(html,/data-action="process-dream"/);assert.doesNotMatch(html,/data-action="process-develop"/);assert.doesNotMatch(html,/data-action="process-done"/);}finally{w.state=old;w.context=context;}
});

test('settings leave the workspace and review offers rework plus stop; failures keep a restart route',()=>{
 const html=view({});assert.doesNotMatch(html,/class="process-settings"|id="process-show"|Журнал ошибок/);assert.match(html,/data-action="process-rework"/);assert.match(html,/data-action="process-cancel"/);
 const old=w.state;try{for(const state of ['planning','running','failed','unknown']){w.state=state;const current=view({});assert.match(current,/data-action="process-cancel"/);if(['failed','unknown'].includes(state))assert.match(current,/data-action="process-(?:retry|uncertain-retry)"/);}}finally{w.state=old;}
});

test('dream controls expose three deformation levels including strong and plastic motifs',()=>{
 const html=processView({state:{...state,quotes:{plan:{ready:true},plan_dream:{ready:true}}},draft:{references:['source'],dream_open:true,dream_intensity:'strong'},E,I:()=>'',money:String});
 assert.match(html,/value="strong" selected/);assert.match(html,/Плавление и текучесть/);assert.match(html,/Морфинг и перетекание/);assert.match(html,/Степень деформации/);
});

test('completed scene shows its continuation source and image selection in the strip even with hidden intermediates',()=>{
 const old=w.state,settings=w.settings;w.state='completed';w.settings={show_intermediates:false};
 try{const html=view({development_open:true,continuation_source:'source'});assert.match(html,/Продолжаем от: source/);assert.match(html,/тапните другую картинку/);assert.match(html,/data-process-preview="source"/);assert.match(html,/Старт для продолжения/);assert.match(html,/Исходная фотография · Файл: 1 МБ/);}finally{w.state=old;w.settings=settings;}
});

test('technical frame is an actual plan node but never requires separate acceptance',()=>{
 const oldSteps=w.steps,oldAssets=state.assets;w.steps=[oldSteps[0],{id:'pad',operation:'prepare_frame',position:15,title:'Техническая подгонка',instruction:'Сохранить кадр целиком',state:'completed',output_id:'padded'},oldSteps[1]];state.assets=[...oldAssets,asset('padded')];
 try{
 const html=view({});assert.match(html,/2. Техническая подгонка — Выполнено/);assert.match(html,/data-plan-node="2"/);assert.doesNotMatch(html,/data-process-preview="padded"/);assert.doesNotMatch(html,/data-step-id="pad"/);assert.match(html,/Техническая подгонка/);
 }finally{w.steps=oldSteps;state.assets=oldAssets;}
});

test('fantasy has a direct button, optional dictation and no required presets or intensity controls',()=>{
 const html=processView({state:{...state,quotes:{plan:{ready:true},direct_fantasy:{ready:true}}},draft:{references:['source'],fantasy_open:true},E,I:()=>'',money:String});
 assert.doesNotMatch(html,/data-action="process-fantasy"/);assert.match(html,/data-action="process-new-fantasy"/);assert.match(html,/id="fantasy-comment"/);assert.match(html,/data-voice-target="fantasy-comment"/);assert.match(html,/data-action="process-fantasy-plan" >[^<]*Поехали/);assert.doesNotMatch(html,/id="dream-intensity"|id="dream-theme"|id="description"/);
 const old=w.state,ctx=w.context;w.state='completed';w.context={experiment:{mode:'fantasy',origin_id:'source'}};try{const repeated=view({fantasy_open:true});assert.match(repeated,/Ещё фантазия/);assert.match(repeated,/Начинаем от: source/);assert.doesNotMatch(repeated,/data-action="process-develop"/);}finally{w.state=old;w.context=ctx;}
});

test('a corrected plan explains skipped preparation rather than presenting a blocking error',()=>{
 const previous=w.context;w.context={plan_adjustment:{skipped_steps:[{operation:'image_edit',title:'Реставрация'}]}};
 try{const html=view({});assert.match(html,/Подготовительные этапы \(Реставрация\) исключены/);assert.match(html,/они не запускались и не оплачиваются/);}finally{w.context=previous;}
});

test('creative proposal shows saved levels, full story and mandatory accept or rework actions',()=>{
 const proposal={...w,state:'brief_review',steps:[],context:{experiment:{controls:{freedom:80,connection:60,humor:20,grotesque:0},animate:true,duration_request:10},director:{brief:{title:'Путешествие',intent:'Покой',anchors:['Кресло'],transformation:'Бумажный корабль',development:['Складывается','Плывёт'],ending:'Море'}}}};
 const render=draft=>processView({state:{...state,workflows:[proposal]},draft:{workflow_id:'flow',...draft},E,I:()=>'',money:String});
 const html=render({fantasy_controls:{humor:100}});assert.match(html,/Свобода 4\/5 · Связь 3\/5 · Юмор 1\/5 · Гротеск 0\/5 · Видео 10 с/);assert.match(html,/Складывается/);assert.match(html,/Плывёт/);assert.match(html,/data-action="process-approve-brief"/);assert.match(html,/data-action="process-rework-brief"/);assert.doesNotMatch(html,/<progress/);
 const editing=render({fantasy_open:true,fantasy_engine:'new',fantasy_controls:{humor:100},fantasy_request:'Новый сюжет'});assert.match(editing,/data-action="process-return-brief"/);assert.match(editing,/id="fantasy-comment"/);assert.match(editing,/Новый сюжет/);assert.match(editing,/class="fantasy-tuning" open/);assert.doesNotMatch(editing,/data-action="process-approve-brief"/);
});

test('reviewed plan offers visible rework and cancellation before image or video generation',()=>{
 const previous=w.state;try{w.state='plan_review';const html=view({feedback_open:true});assert.match(html,/data-action="process-rework-plan"/);assert.match(html,/data-action="process-cancel">Остановить/);assert.match(html,/data-action="process-replan"/);assert.match(html,/Замечание необязательно/);assert.match(html,/изображения и видео до принятия не генерируются/);}finally{w.state=previous;}
});


test('photo entry orders preview, history ribbon, references, shortcuts and wish; empty entry cannot start',()=>{
 const render=draft=>processView({state:{...state,workflows:[],quotes:{plan:{ready:true}},incidents:[]},draft:{entry:'photo',description:'',references:[],...draft},E,I:()=>'',money:String});
 const empty=render({});assert.doesNotMatch(empty,/Что создадим|Пользовательские настройки|Журнал ошибок|fantasy-launch/);
 const order=['class="process-empty"','aria-label="Исходник и результаты"','photo-add-reference','operation-carousel','id="description"','data-action="process-photo-start"'];
 for(let i=1;i<order.length;i++)assert.ok(empty.indexOf(order[i-1])<empty.indexOf(order[i]));
 assert.match(empty,/data-action="process-photo-start"[^>]*disabled/);assert.match(render({description:'Восстанови'}),/data-action="process-photo-start"[^>]*disabled/);
 assert.match(render({references:['source']}),/data-action="process-photo-start"[^>]*disabled/);
 const ready=render({references:['source'],photo_actions:['restore','color']});assert.doesNotMatch(ready,/data-action="process-photo-start"[^>]*disabled/);assert.doesNotMatch(ready,/photo-start-hint/);assert.match(ready,/data-min-rows="3"/);assert.match(ready,/Убрать операцию Восстановить/);
});


test('photo history keeps the original and earlier results, highlights the newest, and offers comparison for images only',async()=>{
 const {photoSession,photoPreview,photoRibbon}=await import('../public/photo-workspace.js');
 const assets=[asset('original'),asset('restored'),asset('colored'),asset('movie','video/mp4')];
 const first={id:'a',source_id:'original',context:{entry:'photo'},steps:[{operation:'prepare_frame',output_id:'technical'}, {output_id:'restored',title:'Восстановление'}]};
 const second={id:'b',parent_id:'a',source_id:'restored',context:{entry:'photo'},steps:[{output_id:'colored',title:'Цветность'},{output_id:'movie',title:'Оживление'}]};
 const local={assets,workflows:[first,second]},session=photoSession(second,local);assert.equal(session.source.id,'original');assert.equal(session.steps.length,3);
 const ribbon=photoRibbon({source:session.source,display:assets[1],steps:session.steps,draft:{},w:second,state:local,E,I:()=>''});
 assert.match(ribbon,/data-process-preview="original"/);assert.doesNotMatch(ribbon,/download=/);assert.match(ribbon,/latest-result[^]*data-process-preview="movie"/);assert.doesNotMatch(ribbon,/process-photo-remove-source/);
 const compare=photoPreview({source:assets[0],display:assets[2],draft:{photo_compare:true},E,I:()=>''});assert.match(compare,/До обработки/);assert.match(compare,/data-photo-compare/);
 assert.doesNotMatch(photoPreview({source:assets[0],display:assets[3],draft:{photo_compare:true},E,I:()=>''}),/data-photo-compare/);
});


test('failed video gives a prominent actionable recovery without exposing provider diagnostics in the workspace',()=>{
 const failed={...w,state:'failed',error:'HTTP 400 generate_audio is not supported for this model.',steps:[{...w.steps[0],state:'completed'},{...w.steps[1],state:'failed',job_id:'bad-video'}]};
 const html=processView({state:{...state,workflows:[failed]},draft:{workflow_id:'flow'},E,I:()=>'',money:String});
 assert.match(html,/class="process-recovery" role="alert"/);assert.match(html,/Продолжить/);assert.match(html,/Журнал ошибок и настройки/);assert.doesNotMatch(html,/generate_audio|HTTP 400/);
 assert.ok(html.indexOf('class="process-recovery"')>html.indexOf('class="process-media"'));
 assert.equal((html.match(/data-action="process-retry"/g)||[]).length,1);
});


test('photo work area stays before compact plan and recovery; editing is explicit and row details remain available',()=>{
 const failed={...w,context:{entry:'photo'},state:'failed',error:'HTTP 400 generate_audio is not supported',steps:[{...w.steps[0],state:'completed',started:'2026-12-03T00:00:00Z'},{...w.steps[1],state:'failed'}]};
 const render=draft=>processView({state:{...state,workflows:[failed]},draft:{workflow_id:'flow',...draft},E,I:()=>'',money:String});
 const html=render({});assert.ok(html.indexOf('class="photo-preview"')<html.indexOf('class="operation-plan"'));assert.ok(html.indexOf('class="operation-plan"')<html.indexOf('class="process-recovery"'));
 assert.equal((html.match(/id="process-wish"/g)||[]).length,1);assert.match(html,/data-plan-row/);assert.match(html,/Расход: 1 ед./);assert.doesNotMatch(html,/id="flow-comment"/);
 assert.match(render({feedback_open:true}),/id="flow-comment"/);
 const complete=processView({state:{...state,workflows:[{...failed,state:'completed'}]},draft:{workflow_id:'flow'},E,I:()=>'',money:String});assert.doesNotMatch(complete,/data-action="process-done"|class="process-finish/);assert.ok(!complete.includes('>Скачать</a>'));assert.match(complete,/aria-label="Скачать:/);assert.ok(complete.indexOf('Подробности обработки')<complete.indexOf('Ваше пожелание'));
});
