export const MAX_READING_AGE_MS = 150;
export const DRIVE_INTERVAL_MS = 40;

type Landscape = 90 | 270;

export interface TiltReading {
  beta: number;
  gamma: number;
  landscape: Landscape;
  at: number;
}

export function landscapeAngle(
  orientation: Pick<ScreenOrientation, "type" | "angle"> | undefined,
  legacyAngle: number | undefined,
): Landscape | null {
  if (orientation && (orientation.type === "portrait-primary" || orientation.type === "portrait-secondary")) {
    return null;
  }
  const angle = orientation?.angle ?? legacyAngle;
  if (angle === 90) return 90;
  if (angle === 270 || angle === -90) return 270;
  return null;
}

export function currentLandscape(): Landscape | null {
  return landscapeAngle(window.screen.orientation, window.orientation);
}

function normalize(angle: number): number {
  const magnitude = Math.abs(angle);
  if (magnitude <= 5) return 0;
  return Math.sign(angle) * Math.min(1, (magnitude - 5) / 20);
}

function landscapeRoll({ beta }: TiltReading): number {
  return Math.abs(beta) > 90 ? Math.sign(beta) * (180 - Math.abs(beta)) : beta;
}

export function tiltAxes(reading: TiltReading) {
  const sign = reading.landscape === 90 ? 1 : -1;
  const roll = landscapeRoll(reading);
  return {
    steering: normalize(sign * roll),
  };
}
