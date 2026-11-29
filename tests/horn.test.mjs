import test from 'node:test';
import assert from 'node:assert/strict';
import {parseServerMessage} from '../frontend/src/services/protocol.ts';

test('horn status validates booleans/errors and accepts older servers',()=>{
  const status={type:'status',driverConnected:true,cameraConnected:false,cameraStreaming:false,pairId:null,
    robot:{mode:'thymio',left:0,right:0,stopReason:null,phase:'idle',detail:''}};
  const parse=fields=>parseServerMessage(JSON.stringify({...status,robot:{...status.robot,...fields}}));
  assert.ok(parse({}));
  for(const hornError of [null,'sd-missing','unconfirmed']) assert.ok(parse({hornActive:false,hornRequested:true,hornError}));
  for(const bad of [{hornActive:1},{hornRequested:'true'},{hornError:'anything'}]) assert.equal(parse(bad),null);
});
