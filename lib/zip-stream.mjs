import {createReadStream} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fail} from './store.mjs';

const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crcUpdate(crc,chunk){for(const byte of chunk)crc=table[(crc^byte)&255]^(crc>>>8);return crc>>>0;}
const buffer=n=>Buffer.alloc(n);
export function zipPlan(entries){
 if(!entries.length)throw fail('В пакете пока нет готовых итоговых файлов',409);
 let length=22;
 if(entries.length>65535)throw fail('Слишком много файлов для одного ZIP',413);
 const files=entries.map(e=>{const name=Buffer.from(e.name,'utf8');if(!name.length||name.length>65535||!Number.isSafeInteger(e.size)||e.size<0)throw fail('Некорректный файл архива',409);length+=30+name.length+e.size+16+46+name.length;return {...e,name};});
 if(length>0xffffffff)throw fail('Размер ZIP превышает 4 ГБ. Скачайте результаты отдельных фотографий.',413);
 return {files,length};
}
async function* contents({files}){
 let offset=0;const directory=[];
 for(const file of files){
  const start=offset,header=buffer(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x808,6);header.writeUInt16LE(33,12);header.writeUInt16LE(file.name.length,26);
  yield header;yield file.name;offset+=header.length+file.name.length;
  let crc=0xffffffff,size=0;
  for await(const chunk of createReadStream(file.path)){crc=crcUpdate(crc,chunk);size+=chunk.length;if(size>file.size)throw Error('Archive source changed');yield chunk;}
  if(size!==file.size)throw Error('Archive source changed');crc=(crc^0xffffffff)>>>0;offset+=size;
  const descriptor=buffer(16);descriptor.writeUInt32LE(0x08074b50);descriptor.writeUInt32LE(crc,4);descriptor.writeUInt32LE(size,8);descriptor.writeUInt32LE(size,12);yield descriptor;offset+=16;
  const central=buffer(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x808,8);central.writeUInt16LE(33,14);central.writeUInt32LE(crc,16);central.writeUInt32LE(size,20);central.writeUInt32LE(size,24);central.writeUInt16LE(file.name.length,28);central.writeUInt32LE(start,42);directory.push(central,file.name);
 }
 const directoryStart=offset;for(const chunk of directory){yield chunk;offset+=chunk.length;}
 const end=buffer(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(offset-directoryStart,12);end.writeUInt32LE(directoryStart,16);yield end;
}
export async function sendZip(res,plan,{full=false}={}){
 res.writeHead(200,{'Content-Type':'application/zip','Content-Length':plan.length,'Content-Disposition':'attachment; filename="'+(full?'FunnyFrame-all-materials.zip':'FunnyFrame-results.zip')+'"','Cache-Control':'private, no-store'});
 await pipeline(Readable.from(contents(plan)),res);
}
