export const MAX_READING_AGE_MS = 750;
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

export const FULL_TURN_ANGLE = 70;

function normalize(angle: number): number {
  return angle === 0 ? 0 : Math.max(-1, Math.min(1, angle / FULL_TURN_ANGLE));
}

function landscapeRoll({ beta }: TiltReading): number {
  return Math.abs(beta) > 90 ? Math.sign(beta) * (180 - Math.abs(beta)) : beta;
}

export function steeringAngle(reading: TiltReading) {
  return (reading.landscape === 90 ? 1 : -1) * landscapeRoll(reading);
}

export function tiltAxes(reading: TiltReading) {
  return {
    throttle: 0,
    steering: normalize(steeringAngle(reading)),
  };
}
