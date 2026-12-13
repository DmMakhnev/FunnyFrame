import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DEFAULT_PROMPTS} from '../lib/operations.mjs';
import {CREATIVE_LIBRARY} from '../lib/creative-fantasy.mjs';

// Explicit destination; never modifies live settings. Exports contain prompts, not keys/media/user requests.
const [dataArg,outArg]=process.argv.slice(2);
if(!dataArg||!outArg)throw Error('node scripts/audit-fantasy.mjs DATA_DIRECTORY NEW_OUTPUT_DIRECTORY');
const data=resolve(dataArg),out=resolve(outArg);
if(existsSync(out))throw Error('Выберите новый каталог аудита');
const db=new DatabaseSync(join(data,'workshop.sqlite'),{readOnly:true});
try{
  const rows=db.prepare('SELECT a.operation,a.revision,a.system_prompt,c.name,c.model FROM assignments a LEFT JOIN connections c ON c.id=a.connection_id ORDER BY a.operation').all();
  const summary={created:new Date().toISOString(),read_only:true,operations:[],library:{version:CREATIVE_LIBRARY.version,settings:CREATIVE_LIBRARY.settings,categories:Object.fromEntries(Object.entries(CREATIVE_LIBRARY.categories).map(([key,cards])=>[key,{count:cards.length,ids:cards.map(c=>c.id)}]))},workflow_modes:db.prepare("SELECT COALESCE(json_extract(context,'$.experiment.mode'),'ordinary') mode,COUNT(*) count FROM workflows GROUP BY mode").all()};
  mkdirSync(out,{recursive:true});
  for(const row of rows){
    const prompt=row.system_prompt||'';
    const markers=prompt.split('\n').map(line=>line.match(/^([А-ЯЁ A-Z0-9«»—.-]{8,})[: ]/u)?.[1]).filter(Boolean);
    summary.operations.push({operation:row.operation,revision:row.revision,model_name:row.name,model:row.model,characters:prompt.length,default_characters:DEFAULT_PROMPTS[row.operation]?.length||0,matches_default:prompt===DEFAULT_PROMPTS[row.operation],sha256:createHash('sha256').update(prompt).digest('hex'),markers});
    writeFileSync(join(out,row.operation+'.txt'),prompt+'\n');
  }
  writeFileSync(join(out,'inventory.json'),JSON.stringify(summary,null,2)+'\n');
  writeFileSync(join(out,'library.json'),JSON.stringify(CREATIVE_LIBRARY,null,2)+'\n');
  console.log(JSON.stringify(summary,null,2));
}finally{db.close();}
