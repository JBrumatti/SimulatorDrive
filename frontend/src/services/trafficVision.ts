export interface StopDetection { active: boolean; score: number }
export const TRAFFIC_LIGHT_COLORS = ["red", "yellow", "green"] as const;
export type TrafficLightColor = typeof TRAFFIC_LIGHT_COLORS[number];

export interface TrafficLightBox { x: number; y: number; width: number; height: number }
export interface TrafficLightReading {
  color: TrafficLightColor;
  box: TrafficLightBox;
  size: number;
  trackId: number;
}

export interface TrafficDetection {
  stop: StopDetection;
  trafficLight: ({ score: number } & (TrafficLightReading | { color?: never })) | null;
  // Pavement markings are reserved in the protocol.
  crossing: { sign: boolean; stripes: boolean };
}

export function emptyTrafficDetection(): TrafficDetection {
  return { stop: { active: false, score: 0 }, trafficLight: null, crossing: { sign: false, stripes: false } };
}
