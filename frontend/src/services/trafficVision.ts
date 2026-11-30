export interface StopDetection { active: boolean; score: number }
export interface TrafficDetection {
  stop: StopDetection;
  trafficLight: { score: number } | null;
  // Reserved: the standard COCO model has no crossing-sign class.
  crossing: { sign: boolean; stripes: boolean };
}

export function emptyTrafficDetection(): TrafficDetection {
  return { stop: { active: false, score: 0 }, trafficLight: null, crossing: { sign: false, stripes: false } };
}
