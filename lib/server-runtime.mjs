import {timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';

export function clientAddress(req,proxyToken=''){
 const supplied=req.headers['x-funnyframe-proxy'];
 if(proxyToken&&typeof supplied==='string'&&Buffer.byteLength(supplied)===Buffer.byteLength(proxyToken)&&timingSafeEqual(Buffer.from(supplied),Buffer.from(proxyToken))){
  const address=req.headers['x-funnyframe-client-ip'];if(typeof address==='string'&&isIP(address))return address;
 }
 return req.socket.remoteAddress;
}
export function maintenanceBlocks(method,path){
 return !['GET','HEAD'].includes(method)&&path.startsWith('/api/')&&!['/api/login','/api/logout','/api/assets/storage'].includes(path);
}
