import {test} from 'node:test';
import assert from 'node:assert/strict';
import {videoRequestOptions} from '../lib/model-policy.mjs';
import {catalogEntry} from '../lib/model-health.mjs';

test('audio defaults adapt to model features without leaking settings between models',()=>{
  const original={generate_audio:true,seed:4};
  assert.deepEqual(videoRequestOptions({model:'tbc/mischief-1'},original),{seed:4});
  assert.deepEqual(original,{generate_audio:true,seed:4});
  assert.deepEqual(videoRequestOptions({model:'heygen/heygen-video-1'},{generate_audio:false}),{});
  assert.deepEqual(videoRequestOptions({model:'heygen/heygen-video-1'}),{});
  assert.deepEqual(videoRequestOptions({model:'unclassified-video-model'},{generate_audio:true}),{});
  assert.deepEqual(videoRequestOptions({model:'unclassified-video-model'},{}),{});
});

test('documented catalog audio capabilities take effect without a model-name check',()=>{
  for(const [row,expected] of [[{supports_audio:false},{}],[{always_generates_audio:true},{}],[{audio_generation:'optional'},{generate_audio:false}]]){
    const catalog=catalogEntry({id:'future-model',...row});
    assert.deepEqual(videoRequestOptions({model:'future-model',catalog:JSON.stringify(catalog)},{generate_audio:false}),expected);
  }
});


test('native sound and accepting a sound toggle are independent, with explicit catalog support taking precedence',()=>{
 const supports=catalogEntry({id:'heygen/heygen-video-1',always_generates_audio:true,supported_parameters:['generate_audio']});
 assert.deepEqual(videoRequestOptions({model:supports.id,catalog:JSON.stringify(supports)},{generate_audio:false}),{generate_audio:true});
 for(const row of [{supported_parameters:['prompt_enhancement']},{supported_parameters:[]}]){
  const catalog=catalogEntry({id:supports.id,...row});
  assert.deepEqual(videoRequestOptions({model:supports.id,catalog:JSON.stringify(catalog)},{generate_audio:true}),{});
 }
 assert.deepEqual(videoRequestOptions({model:supports.id,catalog:JSON.stringify(supports)},{generate_audio:true},['generate_audio']),{});
});
