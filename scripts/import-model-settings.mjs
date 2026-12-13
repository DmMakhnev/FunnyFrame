import {readFileSync} from 'node:fs';
import {Store} from '../lib/store.mjs';
import {importModelSettings} from '../lib/model-settings-transfer.mjs';
if(!process.env.WORKSHOP_DATA||!process.argv[2]||!process.argv[3])throw new Error('Set WORKSHOP_DATA and provide encrypted settings and source key files.');
const s=new Store(process.env.WORKSHOP_DATA);try{console.log(JSON.stringify(importModelSettings(s,JSON.parse(readFileSync(process.argv[2],'utf8')),readFileSync(process.argv[3]))));}finally{s.close();}
