export interface StopDetection { active: boolean; score: number }
export interface TrafficDetection {
  stop: StopDetection;
  trafficLight: { score: number } | null;
  // Pavement markings are reserved in the protocol.
  crossing: { sign: boolean; stripes: boolean };
}

export function emptyTrafficDetection(): TrafficDetection {
  return { stop: { active: false, score: 0 }, trafficLight: null, crossing: { sign: false, stripes: false } };
}
