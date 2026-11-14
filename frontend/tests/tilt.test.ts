import assert from "node:assert/strict";
import { test } from "node:test";
import { landscapeAngle, tiltAxes, type TiltReading } from "../src/services/tilt.ts";

function reading(landscape: TiltReading["landscape"], beta: number, gamma: number): TiltReading {
  return { landscape, beta, gamma, at: 0 };
}

test("recognizes both landscape angles, including the Safari fallback", () => {
  assert.equal(landscapeAngle({ type: "landscape-primary", angle: 90 }, undefined), 90);
  assert.equal(landscapeAngle({ type: "landscape-secondary", angle: 270 }, undefined), 270);
  assert.equal(landscapeAngle(undefined, -90), 270);
  assert.equal(landscapeAngle(undefined, 0), null);
  assert.equal(landscapeAngle(undefined, undefined), null);
});

test("the two landscape orientations map the same gestures to the same axes", () => {
  for (const orientation of [90, 270] as const) {
    const sign = orientation === 90 ? 1 : -1;
    const neutral = reading(orientation, 0, -50 * sign);
    const axes = (roll: number, pitch: number) =>
      tiltAxes(reading(orientation, roll * sign, (-50 + pitch) * sign), neutral);
    assert.deepEqual(axes(5, -5), { throttle: 0, steering: 0 });
    assert.deepEqual(axes(0, 15), { throttle: 0.5, steering: 0 });
    assert.deepEqual(axes(0, -15), { throttle: -0.5, steering: 0 });
    assert.deepEqual(axes(15, 0), { throttle: 0, steering: 0.5 });
    assert.deepEqual(axes(-15, 0), { throttle: 0, steering: -0.5 });
    assert.deepEqual(axes(30, 30), { throttle: 1, steering: 1 });
  }
});

test("passing through upright does not reverse throttle or introduce steering", () => {
  assert.deepEqual(tiltAxes(reading(90, 180, 80), reading(90, 0, -90)), { throttle: -0.25, steering: 0 });
  assert.deepEqual(tiltAxes(reading(270, -180, -80), reading(270, 0, 90)), { throttle: -0.25, steering: 0 });
  assert.deepEqual(tiltAxes(reading(90, -179, -80), reading(90, 179, -80)), { throttle: 0, steering: 0 });
});

test("switching landscape orientation invalidates the calibration", () => {
  assert.equal(tiltAxes(reading(270, 0, 60), reading(90, 0, -60)), null);
});
