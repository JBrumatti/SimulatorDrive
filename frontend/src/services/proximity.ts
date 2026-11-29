import type { ReceivedSensors } from "./protocol";

export const SENSOR_LABELS = [
  "Frente esquerda", "Frente meio-esquerda", "Frente centro",
  "Frente meio-direita", "Frente direita", "Trás esquerda", "Trás direita",
];

export function proximityLevel(percent: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(percent) || percent < 27) return 0;
  if (percent < 53) return 1;
  if (percent < 79) return 2;
  return 3;
}

export function sensorsAreFresh(sensors: ReceivedSensors | null, now: number, connected: boolean) {
  if (!connected || !sensors || sensors.message.raw === null || sensors.message.percent === null
    || sensors.message.ageMs === null) return false;
  const age = sensors.message.ageMs + Math.max(0, now - sensors.receivedAt);
  return age <= sensors.message.staleAfterMs;
}
