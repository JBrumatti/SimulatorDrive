import { emptyTrafficDetection, type TrafficDetection } from "./trafficVision";
import { selectTrafficLight, trackTrafficLight, type LightCandidate } from "./trafficLight";

export type TrafficDetectorState = "loading" | "ready" | "unavailable";
interface BoundingBox {
  originX: number;
  originY: number;
  width: number;
  height: number;
}
interface Detection {
  boundingBox?: BoundingBox;
  categories: { categoryName: string; score: number }[];
}
type VideoFrameSource = HTMLVideoElement | HTMLCanvasElement;
interface Detector {
  detectForVideo(source: VideoFrameSource, timestamp: number): { detections: Detection[] };
  close(): void;
}

const VISION_ROOT = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
const COCO_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";
const CROSSING_MODEL_URL = "/models/h7-v1.tflite";
const CROSSING_LABEL = "pedestrian crossing sign";
const COCO_THRESHOLD = 0.4;
const CROSSING_THRESHOLD = 0.56;
const CROSSING_INPUT_SIZE = 320;
const CROSSING_MIN_HEIGHT_RATIO = 0.15;
const FRAME_MAX_AGE_MS = 1000;

async function loadDetector(modelAssetPath: string, categoryAllowlist: string[], scoreThreshold: number, maxResults: number): Promise<Detector> {
  const vision = await import(/* @vite-ignore */ `${VISION_ROOT}/vision_bundle.mjs`) as {
    FilesetResolver: { forVisionTasks(path: string): Promise<unknown> };
    ObjectDetector: { createFromOptions(files: unknown, options: object): Promise<Detector> };
  };
  const files = await vision.FilesetResolver.forVisionTasks(`${VISION_ROOT}/wasm`);
  return vision.ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath, delegate: "CPU" },
    runningMode: "VIDEO",
    categoryAllowlist,
    scoreThreshold,
    maxResults,
  });
}

class StableValue {
  value = false;
  private candidate = false;
  private frames = 0;

  update(next: boolean): boolean {
    this.frames = next === this.candidate ? this.frames + 1 : 1;
    this.candidate = next;
    if (this.frames >= 2) this.value = next;
    return this.value;
  }

  clear() {
    this.value = this.candidate = false;
    this.frames = 0;
  }
}

function startFrameAnalysis(video: HTMLVideoElement, {
  load, intervalMs, source, onDetections, onClear, onState, startAfter = Promise.resolve(),
}: {
  load: () => Promise<Detector>;
  intervalMs: number;
  source: () => VideoFrameSource;
  onDetections: (detections: Detection[]) => void;
  onClear: () => void;
  onState: (state: TrafficDetectorState) => void;
  startAfter?: Promise<void>;
}) {
  let running = true;
  let detector: Detector | undefined;
  let animation: number | undefined;
  let loadTimeout: number | undefined;
  let lastFrame = -1;
  let lastAnalysis = performance.now() - intervalMs;
  let finishLoading: () => void;
  const loaded = new Promise<void>((resolve) => { finishLoading = resolve; });

  function stop(unavailable = false) {
    if (!running) return;
    running = false;
    window.clearTimeout(loadTimeout);
    window.clearInterval(freshness);
    if (animation !== undefined) window.cancelAnimationFrame(animation);
    try {
      detector?.close();
    } catch {
      // The failed detector may already be closed by the runtime.
    }
    detector = undefined;
    finishLoading();
    onClear();
    if (unavailable) onState("unavailable");
  }

  function analyse() {
    if (!running || !detector) return;
    const now = performance.now();
    if (now - lastAnalysis >= intervalMs && !document.hidden && video.readyState >= 2) {
      const frame = video.getVideoPlaybackQuality?.().totalVideoFrames || video.currentTime;
      if (frame !== lastFrame) {
        lastFrame = frame;
        lastAnalysis = now;
        try {
          const { detections } = detector.detectForVideo(source(), now);
          if (performance.now() - now > FRAME_MAX_AGE_MS) onClear();
          else onDetections(detections);
        } catch {
          stop(true);
          return;
        }
      }
    }
    animation = window.requestAnimationFrame(analyse);
  }

  onState("loading");
  const freshness = window.setInterval(() => {
    if (detector && (performance.now() - lastAnalysis > FRAME_MAX_AGE_MS || document.hidden)) onClear();
  }, 250);
  void startAfter.then(async () => {
    if (!running) return;
    loadTimeout = window.setTimeout(() => stop(true), 30_000);
    const next = await load();
    if (!running) {
      next.close();
      return;
    }
    detector = next;
    window.clearTimeout(loadTimeout);
    onState("ready");
    animation = window.requestAnimationFrame(analyse);
    finishLoading();
  }).catch(() => stop(true));

  return { loaded, stop };
}

function crossingImageBounds(video: HTMLVideoElement): BoundingBox {
  const scale = CROSSING_INPUT_SIZE / Math.max(video.videoWidth, video.videoHeight, 1);
  const width = Math.round(video.videoWidth * scale);
  const height = Math.round(video.videoHeight * scale);
  return {
    originX: Math.floor((CROSSING_INPUT_SIZE - width) / 2),
    originY: Math.floor((CROSSING_INPUT_SIZE - height) / 2),
    width,
    height,
  };
}

function isNearbyCrossing(box: BoundingBox | undefined, image: BoundingBox): boolean {
  if (!box || ![box.originX, box.originY, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) {
    return false;
  }
  const shortSide = Math.min(image.width, image.height);
  const visibleWidth = Math.min(box.originX + box.width, image.originX + image.width) - Math.max(box.originX, image.originX);
  const visibleHeight = Math.min(box.originY + box.height, image.originY + image.height) - Math.max(box.originY, image.originY);
  return shortSide > 0 && visibleWidth > 0 && visibleHeight >= shortSide * CROSSING_MIN_HEIGHT_RATIO;
}

function crossingFrame(video: HTMLVideoElement): () => HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = CROSSING_INPUT_SIZE;
  const context = canvas.getContext("2d", { alpha: false });
  if (context) context.fillStyle = "#000";

  return () => {
    if (!context) throw new Error("Canvas de análise indisponível.");
    const { originX, originY, width, height } = crossingImageBounds(video);
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(video, originX, originY, width, height);
    return canvas;
  };
}

function bestScore(detections: Detection[], label: string, threshold: number): number {
  let best = 0;
  for (const { categories } of detections) {
    for (const { categoryName, score } of categories) {
      if (categoryName === label && Number.isFinite(score) && score >= threshold && score <= 1) {
        best = Math.max(best, score);
      }
    }
  }
  return best;
}

function lightCandidates(detections: Detection[], frameWidth: number, frameHeight: number): LightCandidate[] {
  if (!frameWidth || !frameHeight) return [];
  const candidates: LightCandidate[] = [];
  for (const detection of detections) {
    const box = detection.boundingBox;
    const score = bestScore([detection], "traffic light", COCO_THRESHOLD);
    if (!score || !box || ![box.originX, box.originY, box.width, box.height].every(Number.isFinite)) continue;
    const left = Math.max(0, box.originX);
    const top = Math.max(0, box.originY);
    const width = Math.min(frameWidth, box.originX + box.width) - left;
    const height = Math.min(frameHeight, box.originY + box.height) - top;
    if (width <= 0 || height <= 0) continue;
    candidates.push({
      score,
      box: { x: left / frameWidth, y: top / frameHeight, width: width / frameWidth, height: height / frameHeight },
      size: Math.min(1, Math.max(width, height) / Math.min(frameWidth, frameHeight)),
    });
  }
  return candidates;
}

export function startTrafficDetection(video: HTMLVideoElement, {
  onChange, onState, onCrossingState,
}: {
  onChange: (detection: TrafficDetection) => void;
  onState: (state: TrafficDetectorState) => void;
  onCrossingState: (state: TrafficDetectorState) => void;
}): () => void {
  const stop = new StableValue();
  const light = new StableValue();
  const crossing = new StableValue();
  const trackLight = trackTrafficLight(video);
  let stopScore = 0;
  let latestLight: TrafficDetection["trafficLight"] = null;
  let lastReport = -Infinity;
  let lastPayload = "";
  let running = true;

  function publish() {
    if (!running) return;
    const detection: TrafficDetection = {
      stop: { active: stop.value, score: stopScore },
      trafficLight: latestLight,
      crossing: { sign: crossing.value, stripes: false },
    };
    const payload = JSON.stringify(detection);
    const now = performance.now();
    if (payload !== lastPayload || now - lastReport >= 500) {
      lastReport = now;
      lastPayload = payload;
      onChange(detection);
    }
  }

  publish();
  const standardAnalysis = startFrameAnalysis(video, {
    load: () => loadDetector(COCO_MODEL_URL, ["stop sign", "traffic light"], COCO_THRESHOLD, 8),
    intervalMs: 200,
    source: () => video,
    onState,
    onDetections: (detections) => {
      const nextStop = bestScore(detections, "stop sign", COCO_THRESHOLD);
      const nextLight = bestScore(detections, "traffic light", COCO_THRESHOLD);
      stopScore = stop.update(nextStop > 0) ? (nextStop || stopScore) : 0;
      const candidate = selectTrafficLight(lightCandidates(detections, video.videoWidth, video.videoHeight));
      const reading = trackLight(candidate);
      const presence = light.update(nextLight > 0);
      latestLight = reading && candidate ? { score: candidate.score, ...reading }
        : presence ? { score: nextLight || latestLight?.score || COCO_THRESHOLD } : null;
      publish();
    },
    onClear: () => {
      stop.clear();
      light.clear();
      trackLight();
      stopScore = 0;
      latestLight = null;
      publish();
    },
  });
  const crossingAnalysis = startFrameAnalysis(video, {
    // Both MediaPipe instances load the runtime through a shared browser global.
    startAfter: standardAnalysis.loaded,
    load: () => loadDetector(CROSSING_MODEL_URL, [CROSSING_LABEL], CROSSING_THRESHOLD, 3),
    intervalMs: 1000 / 3,
    source: crossingFrame(video),
    onState: onCrossingState,
    onDetections: (detections) => {
      const image = crossingImageBounds(video);
      const nearby = detections.filter(({ boundingBox }) => isNearbyCrossing(boundingBox, image));
      crossing.update(bestScore(nearby, CROSSING_LABEL, CROSSING_THRESHOLD) > 0);
      publish();
    },
    onClear: () => {
      crossing.clear();
      publish();
    },
  });

  return () => {
    running = false;
    crossingAnalysis.stop();
    standardAnalysis.stop();
    onChange(emptyTrafficDetection());
  };
}
