import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeDictation,recognizeSpeech} from '../lib/dictation.mjs';
const store={decrypt:()=> 'test-key'},connection={secret:'unused',base_url:'https://stt.example',model:'general'};
test('one continuous minute is recognized as ordered requests of at most thirty seconds',async()=>{
 const audio=Buffer.concat([Buffer.alloc(960000,1),Buffer.alloc(960000,2)]),calls=[];
 assert.equal(decodeDictation({sample_rate:16000,audio_base64:audio.toString('base64')}).length,1920000);
 const text=await recognizeSpeech(store,async(url,o)=>{calls.push(o.body);return Response.json({result:o.body[0]===1?'Начало предложения':'продолжение предложения'});},connection,{},audio);
 assert.equal(calls.length,2);assert.equal(calls[0].length,960000);assert.equal(calls[1][0],2);assert.equal(text,'Начало предложения продолжение предложения');
 assert.throws(()=>decodeDictation({sample_rate:16000,audio_base64:Buffer.alloc(1920002).toString('base64')}),/60 секунд/);
});
test('a late recognition failure retains recognized words and is never retried automatically',async()=>{
 let calls=0;await assert.rejects(recognizeSpeech(store,async()=>{if(++calls===1)return Response.json({result:'Сохранённое начало'});throw new Error('network error');},connection,{},Buffer.alloc(1920000)),e=>e.partialText==='Сохранённое начало');assert.equal(calls,2);
});
