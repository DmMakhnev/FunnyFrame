import {pilotBackup,verifyPilotBackup,activeOperations,restorePilotBackup} from '../lib/pilot-backup.mjs';
const [action,target]=process.argv.slice(2),data=process.env.WORKSHOP_DATA;
if(!data)throw new Error('Set WORKSHOP_DATA explicitly.');
if(action==='active')console.log(activeOperations(data));
else if(action==='backup'&&target)console.log(JSON.stringify(await pilotBackup(data,target)));
else if(action==='verify'&&target)console.log(JSON.stringify(verifyPilotBackup(target)));
else if(action==='restore'&&target&&process.argv[4])console.log(JSON.stringify(restorePilotBackup(target,process.argv[4])));
else throw new Error('Usage: pilot-data.mjs active | backup PATH | verify PATH | restore BACKUP NEW_DIRECTORY');
