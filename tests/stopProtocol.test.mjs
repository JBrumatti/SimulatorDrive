import test from "node:test";
import assert from "node:assert/strict";
import { parseServerMessage } from "../frontend/src/services/protocol.ts";

const status = {
  type: "status", cameraConnected: true, driverConnected: true, cameraStreaming: true, pairId: "pair",
  captureId: "capture", stopAlert: { label: "stop", score: 0.9 },
  robot: { mode: "thymio", left: 0, right: 0, phase: "idle", stopReason: null, detail: "" },
};

test("lê um alerta confirmado e o seu estado limpo", () => {
  assert.deepEqual(parseServerMessage(JSON.stringify(status)).stopAlert, status.stopAlert);
  assert.equal(parseServerMessage(JSON.stringify({ ...status, stopAlert: null })).stopAlert, null);
});

test("rejeita alertas malformados em vez de os mostrar", () => {
  for (const stopAlert of [{ label: "red", score: 0.9 }, { label: "stop", score: 0.59 },
    { label: "stop", score: 1.1 }, { label: "stop", score: true }]) {
    assert.equal(parseServerMessage(JSON.stringify({ ...status, stopAlert })), null);
  }
});

test("tolera um servidor anterior sem os novos campos", () => {
  const { captureId, stopAlert, ...legacy } = status;
  const parsed = parseServerMessage(JSON.stringify(legacy));
  assert.equal(parsed.captureId, null);
  assert.equal(parsed.stopAlert, null);
});
