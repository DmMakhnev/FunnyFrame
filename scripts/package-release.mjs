import {cpSync,mkdirSync,readFileSync,writeFileSync,readdirSync,lstatSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..'),name='funnyframe-'+new Date().toISOString().replaceAll(/[-:.]/g,'').slice(0,15),target=join(root,'work',name);
mkdirSync(target,{recursive:true});
for(const name of ['Dockerfile','.dockerignore','package.json','server.mjs','lib','defaults','public','scripts','deploy'])cpSync(join(root,name),join(target,name),{recursive:true,errorOnExist:true,force:false});
const files=[];
function walk(folder,prefix=''){for(const entry of readdirSync(folder)){const rel=prefix+entry,path=join(folder,entry),stat=lstatSync(path);if(stat.isSymbolicLink())throw new Error('Release must not contain symlinks.');if(stat.isDirectory())walk(path,rel+'/');else files.push({path:rel,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')});}}
walk(target);writeFileSync(join(target,'release-manifest.json'),JSON.stringify({name,created:new Date().toISOString(),files},null,2));
console.log(target);
