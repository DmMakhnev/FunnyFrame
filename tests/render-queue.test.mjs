import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRenderQueue} from '../public/render-queue.js';

test('a completion received while editing remains pending across unchanged polls',()=>{
  const queue=createRenderQueue();
  queue.observe(true);
  assert.equal(queue.ready(false),false);
  queue.observe(false);
  queue.observe(false);
  assert.equal(queue.ready(true),true);
  queue.painted();
  assert.equal(queue.ready(true),false);
});
