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

function shortestDifference(angle: number, neutral: number): number {
  return ((angle - neutral + 540) % 360) - 180;
}

function landscapePitch({ beta, gamma }: TiltReading): number {
  // Beyond upright, the browser folds gamma and changes beta by half a turn.
  return Math.abs(beta) > 90 ? gamma + 180 : gamma;
}

function landscapeRoll({ beta }: TiltReading): number {
  return Math.abs(beta) > 90 ? Math.sign(beta) * (180 - Math.abs(beta)) : beta;
}

export function tiltAxes(reading: TiltReading, neutral: TiltReading) {
  if (reading.landscape !== neutral.landscape) return null;
  const sign = neutral.landscape === 90 ? 1 : -1;
  const pitch = shortestDifference(landscapePitch(reading), landscapePitch(neutral));
  const roll = shortestDifference(landscapeRoll(reading), landscapeRoll(neutral));
  return {
    throttle: normalize(sign * pitch),
    steering: normalize(sign * roll),
  };
}
