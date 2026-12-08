import type { TrafficLightBox, TrafficLightColor, TrafficLightReading } from "./trafficVision";
import { detectPaperTrafficLights, type PaperLight } from "./paperTrafficLight";

// Long side of the frame copy analysed for printed traffic lights.
const ANALYSIS_LONG_SIDE = 320;

export function selectTrafficLight<T extends { box: TrafficLightBox }>(candidates: T[]): T | undefined {
  // Keep the approach window aligned with the backend's check on the report.
  const ahead = candidates.filter(({ box }) => {
    const x = box.x + box.width / 2;
    return x >= 0.25 && x <= 0.75 && box.y + box.height / 2 <= 0.75;
  });
  if (ahead.length === 1) return ahead[0];
  if (candidates.length === 1) return candidates[0];
}

export function readTrafficLights(video: HTMLVideoElement): () => PaperLight[] {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return () => {
    if (!context || !video.videoWidth || !video.videoHeight) return [];
    const scale = Math.min(1, ANALYSIS_LONG_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    return detectPaperTrafficLights(context.getImageData(0, 0, width, height));
  };
}

function overlaps(a: TrafficLightBox, b: TrafficLightBox): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 && width * height >= 0.55 * Math.min(a.width * a.height, b.width * b.height);
}

// A colour is reported once two analyses of distinct frames read it on the same light.
export function trackTrafficLight() {
  let box: TrafficLightBox | undefined;
  let trackId = 0;
  let previous: TrafficLightColor | null = null;

  return (candidate?: PaperLight): TrafficLightReading | null => {
    if (!candidate) {
      previous = null;
      return null;
    }
    if (!box || !overlaps(box, candidate.box)) {
      trackId++;
      previous = null;
    }
    box = candidate.box;
    const stable = candidate.color === previous;
    previous = candidate.color;
    return stable ? { color: candidate.color, box, size: candidate.size, trackId } : null;
  };
}
