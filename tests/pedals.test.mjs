import assert from "node:assert/strict";
import { test } from "node:test";
import { PedalRamp } from "../frontend/src/services/pedals.ts";
import { tiltAxes, MAX_READING_AGE_MS } from "../frontend/src/services/tilt.ts";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("forward reaches full command in 3 seconds at irregular intervals, never above 1", () => {
  const ramp = new PedalRamp();
  ramp.press("accelerator", 0, true);
  for (const now of [11, 110, 800, 1300]) ramp.advance(now);
  near(ramp.magnitude, 1300 / 3000);
  ramp.advance(3000);
  assert.equal(ramp.magnitude, 1);
  ramp.advance(10000);
  assert.equal(ramp.magnitude, 1);
});

test("release coasts to zero in 2 seconds, including partial command", () => {
  const ramp = new PedalRamp();
  ramp.press("accelerator", 0, true);
  ramp.release("accelerator", 3000);
  ramp.advance(4000);
  near(ramp.magnitude, 0.5);
  ramp.advance(5000);
  assert.equal(ramp.magnitude, 0);
  ramp.press("accelerator", 5000, true);
  ramp.release("accelerator", 6500);
  near(ramp.magnitude, 0.5);
  ramp.advance(7500);
  assert.equal(ramp.magnitude, 0);
});

test("brake at rest with confirmed zero progressively drives backwards", () => {
  const ramp = new PedalRamp();
  ramp.press("brake", 0, true);
  ramp.advance(1500);
  assert.equal(ramp.direction, -1);
  near(ramp.magnitude, 0.5);
  ramp.advance(3000);
  assert.equal(ramp.magnitude, 1);
  ramp.release("brake", 3000);
  ramp.advance(5000);
  assert.equal(ramp.magnitude, 0);
});

test("brake in forward motion stops in 0.5 s and cannot reverse in the same gesture", () => {
  const ramp = new PedalRamp();
  ramp.press("accelerator", 0, true);
  ramp.release("accelerator", 3000);
  ramp.press("brake", 3000, false);
  ramp.advance(3250);
  near(ramp.magnitude, 0.5);
  ramp.advance(3500);
  assert.equal(ramp.magnitude, 0);
  ramp.advance(5000);
  ramp.press("brake", 5000, true); // Repeat while held is not a new gesture.
  ramp.advance(6000);
  assert.equal(ramp.direction, 1);
  assert.equal(ramp.magnitude, 0);
  ramp.release("brake", 6000);
  ramp.press("brake", 6000, true);
  ramp.advance(7500);
  assert.equal(ramp.direction, -1);
  near(ramp.magnitude, 0.5);
});

test("a stopped ramp cannot reverse until zero is confirmed and a new gesture begins", () => {
  const ramp = new PedalRamp();
  ramp.press("brake", 0, false);
  ramp.advance(1500);
  ramp.press("brake", 1500, true);
  ramp.advance(3000);
  assert.equal(ramp.magnitude, 0);
  assert.equal(ramp.direction, 1);
  ramp.release("brake", 3000);
  ramp.press("brake", 3000, true);
  ramp.advance(4500);
  near(ramp.direction * ramp.magnitude, -0.5);
});

test("accelerator brakes reverse motion and needs a new stopped gesture for forward", () => {
  const ramp = new PedalRamp();
  ramp.press("brake", 0, true);
  ramp.release("brake", 1500);
  ramp.press("accelerator", 1500, false);
  ramp.advance(1750);
  assert.equal(ramp.magnitude, 0);
  ramp.advance(2500);
  assert.equal(ramp.direction, -1);
  assert.equal(ramp.magnitude, 0);
  ramp.release("accelerator", 2500);
  ramp.press("accelerator", 2500, true);
  ramp.advance(4000);
  assert.equal(ramp.direction, 1);
  near(ramp.magnitude, 0.5);
});

test("both pedals only brake; releasing one cannot resume or reverse", () => {
  for (const first of ["accelerator", "brake"]) {
    const second = first === "accelerator" ? "brake" : "accelerator";
    const ramp = new PedalRamp();
    ramp.press(first, 0, true);
    ramp.press(second, 1500, false);
    ramp.advance(1750);
    assert.equal(ramp.magnitude, 0);
    ramp.release(second, 2000);
    ramp.advance(3000);
    ramp.press(second, 3000, true);
    ramp.advance(4000);
    assert.equal(ramp.magnitude, 0);
    ramp.release(first, 4000);
    ramp.release(second, 4000);
    ramp.press(first, 4000, true);
    ramp.advance(5500);
    near(ramp.magnitude, 0.5);
  }
});

test("same-direction reapplication during coasting resumes acceleration", () => {
  for (const pedal of ["accelerator", "brake"]) {
    const ramp = new PedalRamp();
    ramp.press(pedal, 0, true);
    ramp.release(pedal, 1500);
    ramp.press(pedal, 2000, false);
    near(ramp.magnitude, 0.25);
    ramp.advance(2750);
    near(ramp.magnitude, 0.5);
  }
});

test("stop clears both pedals and cannot resume a previous gesture", () => {
  const ramp = new PedalRamp();
  ramp.press("accelerator", 0, true);
  ramp.advance(1500);
  ramp.stop();
  ramp.advance(2000);
  ramp.advance(4000);
  assert.deepEqual(ramp.snapshot(), { magnitude: 0, acceleratorHeld: false, brakeHeld: false, direction: 1 });
  assert.equal(ramp.canStart(false), false);
  assert.equal(ramp.canStart(true), true);
});

test("repeated input and non-monotonic/non-finite times do not add acceleration", () => {
  const ramp = new PedalRamp();
  ramp.press("accelerator", 0, true);
  ramp.press("accelerator", 1500, true);
  near(ramp.magnitude, 0.5);
  ramp.advance(1000);
  ramp.advance(NaN);
  near(ramp.magnitude, 0.5);
  ramp.advance(3000);
  assert.equal(ramp.magnitude, 1);
});

test("pitch never commands throttle; lateral steering respects both landscape orientations", () => {
  for (const landscape of [90, 270]) {
    for (const gamma of [-90, -45, 0, 45, 90]) {
      const axes = tiltAxes({ beta: 0, gamma, landscape, at: 0 });
      assert.equal(axes.throttle, 0);
      assert.equal(axes.steering, 0);
    }
  }
  assert.equal(tiltAxes({ beta: 70, gamma: -90, landscape: 90, at: 0 }).steering, 1);
  assert.equal(tiltAxes({ beta: -70, gamma: 90, landscape: 270, at: 0 }).steering, 1);
});


const sample = (beta, landscape = 90) => ({beta, gamma:-90, landscape, at:0});
test("steering is linear from zero to full lock at 70 degrees", () => {
  for (const [angle, expected] of [[0,0],[7,0.1],[17.5,0.25],[35,0.5],[52.5,0.75],[70,1]]) {
    near(tiltAxes(sample(angle)).steering, expected);
    near(tiltAxes(sample(-angle)).steering, -expected);
  }
});

test("small angles respond immediately without the former five-degree dead zone", () => {
  near(tiltAxes(sample(1)).steering, 1/70);
  near(tiltAxes(sample(-5)).steering, -5/70);
});

test("steering saturates at the same maximum in both landscape orientations", () => {
  for (const angle of [70,75,85,90]) {
    assert.equal(tiltAxes(sample(angle)).steering, 1);
    assert.equal(tiltAxes(sample(-angle)).steering, -1);
    assert.equal(tiltAxes(sample(angle,270)).steering, -1);
    assert.equal(tiltAxes(sample(-angle,270)).steering, 1);
  }
});

test("throttle remains independent of steering and sensor timeout stays unchanged", () => {
  for (const angle of [-70,-35,-5,0,5,35,70]) assert.equal(tiltAxes(sample(angle)).throttle, 0);
  assert.equal(MAX_READING_AGE_MS, 750);
});
