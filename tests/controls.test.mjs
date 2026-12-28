import test from 'node:test';
import assert from 'node:assert/strict';
import { inputError } from '../ui/controls.mjs';
const connected={device:{id:'test',platform:'android'},mode:'manual',paused:false,busy:false,live:false};
test('video loss disables coordinate input but leaves Android Home and Recent apps available',()=>{
  assert.equal(inputError(connected,'home'),null); assert.equal(inputError(connected,'recent'),null);
  assert.match(inputError(connected,'tap'),/fresh screen/); assert.equal(inputError({...connected,live:true},'tap'),null);
});
test('blocked input has an explicit reason and ownership is enforced',()=>{
  assert.match(inputError({},'home'),/Connect/); assert.match(inputError({...connected,mode:'ai'},'home'),/take control/);
  assert.match(inputError({...connected,paused:true},'home'),/Resume/); assert.match(inputError({...connected,busy:true},'home'),/processing/);
});
test('video loss disables iOS swipes but leaves simulator Home available', () => {
  const state = { ...connected, device: { platform:'ios', type:'real' } };
  for (const action of ['home','recent']) assert.match(inputError(state, action), /fresh/);
  state.device.type = 'simulator';
  assert.equal(inputError(state,'home'), null);
  assert.match(inputError(state,'recent'), /fresh/);
});
