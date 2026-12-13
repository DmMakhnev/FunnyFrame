import {readFileSync,lstatSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(process.argv[2]||'.'),manifest=JSON.parse(readFileSync(resolve(root,'release-manifest.json'),'utf8'));
for(const f of manifest.files){const path=resolve(root,f.path);if(relative(root,path).startsWith('..')||!lstatSync(path).isFile()||createHash('sha256').update(readFileSync(path)).digest('hex')!==f.sha256)throw new Error('Release verification failed.');}
console.log('Release verified: '+manifest.name);
