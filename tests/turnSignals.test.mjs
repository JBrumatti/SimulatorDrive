import assert from "node:assert/strict";
import test from "node:test";
import { toggleTurnSignal } from "../frontend/src/services/turnSignals.ts";
import { parseServerMessage } from "../frontend/src/services/protocol.ts";

test("left and right buttons toggle independently, including both-on mode", () => {
  for (const [current,left,right] of [
    ['off','left','right'], ['left','off','both'], ['right','both','off'], ['both','right','left'],
  ]) {
    assert.equal(toggleTurnSignal(current,'left'),left);
    assert.equal(toggleTurnSignal(current,'right'),right);
  }
});

test("indicator states are validated while older servers remain readable", () => {
  const status={type:'status',driverConnected:true,cameraConnected:false,cameraStreaming:false,
    pairId:null,robot:{mode:'thymio',left:0,right:0,stopReason:null,phase:'idle',detail:''}};
  const parse=robot=>parseServerMessage(JSON.stringify({...status,robot:{...status.robot,...robot}}));
  assert.ok(parse({}));
  for (const side of ['off','left','right','both']) assert.ok(parse({turnSignal:side,turnSignalRequested:side}));
  for (const bad of [true,0,null,'hazards','LEFT']) {
    assert.equal(parse({turnSignal:bad}),null);
    assert.equal(parse({turnSignalRequested:bad}),null);
  }
});
