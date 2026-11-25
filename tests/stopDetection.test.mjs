import test from "node:test";
import assert from "node:assert/strict";
import { startStopDetection } from "../frontend/src/services/stopDetection.ts";

const empty = { detections: [] };
const result = (score, categoryName = "stop sign") => ({
  detections: [{ categories: [{ categoryName, score }] }],
});
const flush = () => new Promise(setImmediate);

function harness(t, detect) {
  const originalWindow = globalThis.window;
  let now = 0;
  let next = 0;
  const frames = new Map();
  const video = { currentTime: 0, readyState: 2 };
  const changes = [];
  const states = [];
  let calls = 0;
  let closed = 0;
  t.mock.method(performance, "now", () => now);
  globalThis.window = {
    setTimeout, clearTimeout,
    requestAnimationFrame: (callback) => { frames.set(++next, callback); return next; },
    cancelAnimationFrame: (id) => frames.delete(id),
  };
  const detector = {
    detectForVideo: (...args) => { calls++; return detect(...args); },
    close: () => { closed++; },
  };
  let stop;
  t.after(() => { stop?.(); globalThis.window = originalWindow; });
  return {
    video, changes, states, detector,
    start: async (factory = async () => detector) => {
      stop = startStopDetection(video, {
        onChange: (value) => changes.push(value), onState: (value) => states.push(value),
      }, factory);
      await flush();
    },
    step: async (advanceVideo = true, elapsed = 200) => {
      now += elapsed;
      if (advanceVideo) video.currentTime += 0.2;
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(now);
      await flush();
    },
    stop: () => stop(),
    get calls() { return calls; },
    get closed() { return closed; },
    get queued() { return frames.size; },
  };
}

test("exige a classe e o limiar em dois fotogramas consecutivos; limpa após dois negativos", async (t) => {
  const samples = [result(0.59), result(0.99, "traffic light"), result(0.6), result(0.9), result(0.8), empty, empty];
  const h = harness(t, () => samples.shift());
  await h.start();
  for (let i = 0; i < 7; i++) await h.step();
  assert.deepEqual(h.changes, [
    { active: false, score: 0 }, { active: true, score: 0.9 }, { active: false, score: 0 },
  ]);
  assert.deepEqual(h.states, ["loading", "ready"]);
});

test("não conta fotogramas repetidos nem analisa mais de cinco vezes por segundo", async (t) => {
  const h = harness(t, () => result(0.9));
  await h.start();
  await h.step();
  await h.step(false);
  assert.equal(h.calls, 1);
  assert.equal(h.changes.at(-1).active, false);
  await h.step(true, 10);
  assert.equal(h.calls, 2);
  await h.step(true, 10);
  assert.equal(h.calls, 2);
  assert.equal(h.changes.at(-1).active, true);
});

test("cancela uma análise pendente e ignora o seu resultado sem sobrepor análises", async (t) => {
  let resolve;
  const h = harness(t, () => new Promise((done) => { resolve = done; }));
  await h.start();
  await h.step();
  await h.step();
  assert.equal(h.calls, 1);
  assert.equal(h.queued, 0);
  h.stop();
  resolve(result(0.99));
  await flush();
  assert.ok(h.changes.every(({ active }) => !active));
  assert.equal(h.closed, 1);
  assert.equal(h.queued, 0);
});

test("liberta um modelo que termina de carregar depois do fim da captura", async (t) => {
  let resolve;
  const h = harness(t, () => result(0.9));
  await h.start(() => new Promise((done) => { resolve = done; }));
  h.stop();
  resolve(h.detector);
  await flush();
  assert.equal(h.closed, 1);
  assert.equal(h.calls, 0);
  assert.deepEqual(h.states, ["loading"]);
});

test("falha na análise limpa um aviso ativo e liberta o detetor", async (t) => {
  let count = 0;
  const h = harness(t, () => {
    if (++count === 3) throw new Error("detetor indisponível");
    return result(0.9);
  });
  await h.start();
  await h.step();
  await h.step();
  assert.equal(h.changes.at(-1).active, true);
  await h.step();
  assert.equal(h.changes.at(-1).active, false);
  assert.equal(h.states.at(-1), "unavailable");
  assert.equal(h.closed, 1);
  assert.equal(h.queued, 0);
});

test("falha ao carregar o modelo mantém o estado inativo", async (t) => {
  const h = harness(t, () => empty);
  await h.start(async () => { throw new Error("modelo inacessível"); });
  assert.equal(h.states.at(-1), "unavailable");
  assert.equal(h.changes.at(-1).active, false);
  assert.equal(h.calls, 0);
});
