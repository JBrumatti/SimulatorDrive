import type { RotationRate } from "./protocol";

type MotionAccess = "granted" | "denied" | "secure-context-required" | "unsupported";

export async function requestMotionAccess(): Promise<MotionAccess> {
  if (!window.isSecureContext) return "secure-context-required";
  if (!window.DeviceMotionEvent) return "unsupported";

  const motion = window.DeviceMotionEvent as typeof DeviceMotionEvent & {
    requestPermission?: () => Promise<"granted" | "denied">;
  };
  try {
    return await motion.requestPermission?.() ?? "granted";
  } catch {
    return "denied";
  }
}

function finiteRate(value: number | null): number | null {
  return Number.isFinite(value) ? value : null;
}

export function subscribeToRotation(onSample: (rate: RotationRate) => void, signal: AbortSignal): void {
  let latest: RotationRate | null = null;

  window.addEventListener("devicemotion", ({ rotationRate }) => {
    if (!rotationRate) return;
    const alpha = finiteRate(rotationRate.alpha);
    const beta = finiteRate(rotationRate.beta);
    const gamma = finiteRate(rotationRate.gamma);
    if (alpha !== null || beta !== null || gamma !== null) latest = { alpha, beta, gamma };
  }, { signal });

  const timer = window.setInterval(() => {
    const sample = latest;
    latest = null;
    if (sample) onSample(sample);
  }, 100);
  signal.addEventListener("abort", () => window.clearInterval(timer), { once: true });
}
