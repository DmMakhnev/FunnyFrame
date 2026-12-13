import {Store,id,now,passwordHash} from '../lib/store.mjs';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';

const directory=process.env.WORKSHOP_DATA;
if(!directory)throw new Error('Set WORKSHOP_DATA explicitly.');
if(!process.stdin.isTTY)throw new Error('Use an interactive console; passwords must not be put in arguments or logs.');
const s=new Store(directory);
try{
 if(s.one('SELECT id FROM users LIMIT 1'))throw new Error('Administrator initialization is allowed only for a new empty user database.');
 const login=process.argv[2]||'admin';
 if(!/^[\p{L}\p{N}_.-]{2,60}$/u.test(login))throw new Error('Invalid login.');
 const muted=new Writable({write(chunk,encoding,callback){callback();}});
 const input=createInterface({input:process.stdin,output:muted,terminal:true});
 process.stdout.write('Administrator password (10–200 characters, input hidden): ');const first=await input.question('');
 process.stdout.write('\nRepeat password: ');const second=await input.question('');input.close();process.stdout.write('\n');
 if(first.length<10||first.length>200||first!==second)throw new Error('Passwords must match and contain 10–200 characters.');
 s.transaction(()=>{if(s.one('SELECT id FROM users LIMIT 1'))throw new Error('Administrator already exists.');s.run("INSERT INTO users(id,login,password,role,budget,created) VALUES(?,?,?,'admin',NULL,?)",id(),login,passwordHash(first),now());});
 console.log('Administrator created. Paid generation remains disabled until configured.');
}finally{s.close();}
