import assert from "node:assert/strict";
import test from "node:test";
import { proximityLevel, sensorsAreFresh } from "../frontend/src/services/proximity.ts";
import { parseServerMessage } from "../frontend/src/services/protocol.ts";

const sample = {
  type:"sensors", reference:5000, staleAfterMs:1000, ageMs:0,
  raw:[0,1350,2650,3950,5000,1000,3000], percent:[0,27,53,79,100,20,60],
};

test("sensor thirds follow exact 27, 53 and 79 percent boundaries", () => {
  for (const [percent,level] of [[0,0],[26.999,0],[27,1],[52.999,1],[53,2],[78.999,2],[79,3],[100,3]]) {
    assert.equal(proximityLevel(percent), level);
  }
});

test("valid sensor snapshots are parsed independently of motion status", () => {
  assert.deepEqual(parseServerMessage(JSON.stringify(sample)), sample);
  const empty = {...sample, raw:null, percent:null, ageMs:null};
  assert.deepEqual(parseServerMessage(JSON.stringify(empty)), empty);
});

test("malformed sensor packets are rejected", () => {
  for (const bad of [
    {raw:[]}, {raw:[0,0,0,0,0,0,true]}, {raw:[0,0,0,0,0,0,-1]},
    {percent:[0,0,0,0,0,0,101]}, {percent:[0,0,0,0,0,0,"50"]}, {percent:null},
    {ageMs:null}, {ageMs:-1}, {reference:0}, {reference:true}, {staleAfterMs:0},
  ]) assert.equal(parseServerMessage(JSON.stringify({...sample,...bad})), null);
});

test("sample freshness includes age on the server and time since receipt", () => {
  const received = {message:{...sample,ageMs:600}, receivedAt:100};
  assert.equal(sensorsAreFresh(received,500,true), true);
  assert.equal(sensorsAreFresh(received,501,true), false);
  assert.equal(sensorsAreFresh(received,100,false), false);
  assert.equal(sensorsAreFresh(null,100,true), false);
  assert.equal(sensorsAreFresh({message:{...sample,raw:null,percent:null,ageMs:null},receivedAt:100},100,true), false);
});

test("a late cached sample is stale immediately, even just received", () => {
  assert.equal(sensorsAreFresh({message:{...sample,ageMs:1100},receivedAt:200},200,true), false);
});
