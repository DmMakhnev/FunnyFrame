import {Store} from '../lib/store.mjs';
import {ownerInvite} from '../lib/owner-invite.mjs';
if(!process.env.WORKSHOP_DATA||!process.env.WORKSHOP_ORIGIN)throw new Error('Set WORKSHOP_DATA and WORKSHOP_ORIGIN.');
const s=new Store(process.env.WORKSHOP_DATA);try{console.log(ownerInvite(s,process.env.WORKSHOP_ORIGIN));}finally{s.close();}
