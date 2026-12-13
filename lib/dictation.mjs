import { fail } from './store.mjs';

// Only transient PCM crosses this boundary. Neither audio nor raw text is journalled.
export function decodeDictation(input) {
  if(input.sample_rate!==16000 || typeof input.audio_base64!=='string' || input.audio_base64.length>2560000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.audio_base64))throw fail('Ожидается моно PCM 16 кГц, не более 60 секунд');
  const bytes=Buffer.from(input.audio_base64,'base64');
  if(bytes.length<3200 || bytes.length>1920000 || bytes.length%2)throw fail('Запишите от 0,1 до 60 секунд речи');
  return bytes;
}

async function recognizeChunk(store,transport,connection,parameters,audio) {
  const options=parameters.request_options||{};
  const query=new URLSearchParams({format:'lpcm',sampleRateHertz:'16000',lang:String(options.lang||'ru-RU'),topic:connection.model||'general'});
  for(const key of ['profanityFilter','rawResults'])if(typeof options[key]==='boolean')query.set(key,String(options[key]));
  const response=await transport(connection.base_url+'/speech/v1/stt:recognize?'+query,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{Authorization:'Api-Key '+store.decrypt(connection.secret),'Content-Type':'application/octet-stream','x-data-logging-enabled':'false'},body:audio
  });
  if(!response.ok)throw Object.assign(new Error(response.status===401?'SpeechKit отклонил API-ключ (401)':response.status===403?'У ключа нет доступа к распознаванию SpeechKit (403)':'SpeechKit вернул HTTP '+response.status),{providerStatus:response.status});
  const chunks=[];let length=0;for await(const chunk of response.body){length+=chunk.length;if(length>100000)throw new Error('Слишком большой ответ SpeechKit');chunks.push(chunk);}
  const result=JSON.parse(Buffer.concat(chunks).toString('utf8')).result;
  if(typeof result!=='string')throw new Error('SpeechKit не вернул текст распознавания');
  return result.slice(0,12000);
}

// Capture stays continuous; each synchronous provider request remains within 30 seconds.
export async function recognizeSpeech(store,transport,connection,parameters,audio){
 const texts=[];for(let offset=0;offset<audio.length;offset+=960000){try{texts.push(await recognizeChunk(store,transport,connection,parameters,audio.subarray(offset,offset+960000)));}catch(error){if(texts.some(Boolean)){error.partialText=texts.join(' ').trim();error.providerStatus=undefined;}throw error;}}
 return texts.join(' ').trim().slice(0,12000);
}
