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

// Same printed light when the centre moved less than half the box.
function sameLight(a: TrafficLightBox, b: TrafficLightBox): boolean {
  const dx = Math.abs(a.x + a.width / 2 - (b.x + b.width / 2));
  const dy = Math.abs(a.y + a.height / 2 - (b.y + b.height / 2));
  return dx <= 0.5 * Math.max(a.width, b.width) && dy <= 0.5 * Math.max(a.height, b.height);
}

const WINDOW = 3;
const MAX_MISSES = 3;

// A colour is confirmed when two of the last three analyses of the same light read it.
// A single different reading does not change it, and up to three analyses without the
// light (a hand over the sheet, a blurred frame) keep the confirmed colour.
export function trackTrafficLight() {
  let box: TrafficLightBox | undefined;
  let size = 0;
  let score = 0;
  let trackId = 0;
  let misses = 0;
  let history: (TrafficLightColor | null)[] = [];
  let confirmed: TrafficLightColor | null = null;

  const reading = (): (TrafficLightReading & { score: number }) | null =>
    confirmed && box ? { color: confirmed, box, size, trackId, score } : null;

  function reset() {
    history = [];
    confirmed = null;
    box = undefined;
  }

  function track(candidate?: PaperLight): (TrafficLightReading & { score: number }) | null {
    if (!candidate) {
      misses++;
      if (misses > MAX_MISSES) {
        reset();
        return null;
      }
      history = [...history, null].slice(-WINDOW);
      return reading();
    }
    if (!box || !sameLight(box, candidate.box)) {
      trackId++;
      history = [];
      confirmed = null;
    }
    misses = 0;
    ({ box, size, score } = candidate);
    history = [...history, candidate.color].slice(-WINDOW);
    if (history.filter((color) => color === candidate.color).length >= 2) confirmed = candidate.color;
    return reading();
  }

  return Object.assign(track, { reset });
}
