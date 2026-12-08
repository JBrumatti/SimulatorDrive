import { emptyTrafficDetection, type TrafficDetection, type TrafficLightColor } from "./trafficVision";
import { readTrafficLights, selectTrafficLight, trackTrafficLight } from "./trafficLight";
import type { PaperLight } from "./paperTrafficLight";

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
const LIGHT_MODEL_URL = "/models/semaforo-v1.tflite";
const LIGHT_LABELS = ["red", "yellow", "green", "ambiguous"];
const CROSSING_LABEL = "pedestrian crossing sign";
const COCO_THRESHOLD = 0.4;
const CROSSING_THRESHOLD = 0.56;
const LIGHT_THRESHOLD = 0.94;
const MODEL_INPUT_SIZE = 320;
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

function startFrameAnalysis<Result>(video: HTMLVideoElement, {
  load, intervalMs, read, fallback, onDetections, onClear, onState, startAfter = Promise.resolve(),
}: {
  load: () => Promise<Detector>;
  intervalMs: number;
  read: (detector: Detector, timestamp: number) => Result;
  fallback?: () => Result;
  onDetections: (detections: Result) => void;
  onClear: () => void;
  onState: (state: TrafficDetectorState) => void;
  startAfter?: Promise<void>;
}) {
  let running = true;
  let canLoad = true;
  let detector: Detector | undefined;
  let animation: number | undefined;
  let loadTimeout: number | undefined;
  let lastFrame = -1;
  let lastAnalysis = performance.now() - intervalMs;
  let finishLoading: () => void;
  const loaded = new Promise<void>((resolve) => { finishLoading = resolve; });

  function releaseDetector() {
    window.clearTimeout(loadTimeout);
    try {
      detector?.close();
    } catch {
      // The failed detector may already be closed by the runtime.
    }
    detector = undefined;
    finishLoading();
  }

  function stop() {
    if (!running) return;
    running = false;
    window.clearInterval(freshness);
    if (animation !== undefined) window.cancelAnimationFrame(animation);
    releaseDetector();
    onClear();
  }

  function unavailable() {
    if (!running || !canLoad) return;
    canLoad = false;
    if (fallback) {
      const hadModel = detector !== undefined;
      releaseDetector();
      if (hadModel) onClear();
    } else {
      stop();
    }
    onState("unavailable");
  }

  function analyse() {
    if (!running || (!detector && !fallback)) return;
    const now = performance.now();
    if (now - lastAnalysis >= intervalMs && !document.hidden && video.readyState >= 2) {
      const frame = video.getVideoPlaybackQuality?.().totalVideoFrames || video.currentTime;
      if (frame !== lastFrame) {
        lastFrame = frame;
        lastAnalysis = now;
        try {
          const detections = detector ? read(detector, now) : fallback?.();
          if (detections === undefined || performance.now() - now > FRAME_MAX_AGE_MS) onClear();
          else onDetections(detections);
        } catch {
          if (detector) unavailable();
          else onClear();
        }
      }
    }
    if (running) animation = window.requestAnimationFrame(analyse);
  }

  onState("loading");
  const freshness = window.setInterval(() => {
    if ((detector || fallback) && (performance.now() - lastAnalysis > FRAME_MAX_AGE_MS || document.hidden)) onClear();
  }, 250);
  if (fallback) animation = window.requestAnimationFrame(analyse);
  void startAfter.then(async () => {
    if (!running) return;
    loadTimeout = window.setTimeout(unavailable, 30_000);
    const next = await load();
    if (!running || !canLoad) {
      next.close();
      return;
    }
    detector = next;
    window.clearTimeout(loadTimeout);
    onState("ready");
    if (fallback) onClear();
    else animation = window.requestAnimationFrame(analyse);
    finishLoading();
  }).catch(unavailable);

  return { loaded, stop };
}

function modelImageBounds(video: HTMLVideoElement): BoundingBox {
  const scale = MODEL_INPUT_SIZE / Math.max(video.videoWidth, video.videoHeight, 1);
  const width = Math.round(video.videoWidth * scale);
  const height = Math.round(video.videoHeight * scale);
  return {
    originX: Math.floor((MODEL_INPUT_SIZE - width) / 2),
    originY: Math.floor((MODEL_INPUT_SIZE - height) / 2),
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

function modelFrame(video: HTMLVideoElement): () => HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = MODEL_INPUT_SIZE;
  const context = canvas.getContext("2d", { alpha: false });
  if (context) context.fillStyle = "#000";

  return () => {
    if (!context) throw new Error("Canvas de análise indisponível.");
    const { originX, originY, width, height } = modelImageBounds(video);
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(video, originX, originY, width, height);
    return canvas;
  };
}

type LightCandidate = PaperLight | (Omit<PaperLight, "color"> & { color: null });

function modelLightCandidates(detections: Detection[], image: BoundingBox): LightCandidate[] {
  const candidates: LightCandidate[] = [];
  const shortSide = Math.min(image.width, image.height);
  if (shortSide <= 0) return candidates;

  for (const { boundingBox: box, categories } of detections) {
    const category = categories.find(({ categoryName, score }) =>
      LIGHT_LABELS.includes(categoryName) && score >= LIGHT_THRESHOLD && score <= 1);
    if (!category || !box || ![box.originX, box.originY, box.width, box.height].every(Number.isFinite)) continue;

    const left = Math.max(box.originX, image.originX);
    const top = Math.max(box.originY, image.originY);
    const width = Math.min(box.originX + box.width, image.originX + image.width) - left;
    const height = Math.min(box.originY + box.height, image.originY + image.height) - top;
    // Discard detections that land mostly in the black letterbox.
    if (width <= 0 || height <= 0 || width * height < 0.65 * box.width * box.height) continue;

    candidates.push({
      color: category.categoryName === "ambiguous" ? null : category.categoryName as TrafficLightColor,
      box: { x: (left - image.originX) / image.width, y: (top - image.originY) / image.height,
        width: width / image.width, height: height / image.height },
      size: Math.min(1, Math.max(width, height) / shortSide),
      score: category.score,
    });
  }
  return candidates;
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

export function startTrafficDetection(video: HTMLVideoElement, {
  onChange, onState, onCrossingState, onLightState,
}: {
  onChange: (detection: TrafficDetection) => void;
  onState: (state: TrafficDetectorState) => void;
  onCrossingState: (state: TrafficDetectorState) => void;
  onLightState: (state: TrafficDetectorState) => void;
}): () => void {
  const stop = new StableValue();
  const cocoLight = new StableValue();
  const light = new StableValue();
  const crossing = new StableValue();
  const readLights = readTrafficLights(video);
  const trackLight = trackTrafficLight();
  let stopScore = 0;
  let cocoLightScore = 0;
  let latestLight: TrafficDetection["trafficLight"] = null;
  let lastReport = -Infinity;
  let lastPayload = "";
  let running = true;

  function publish() {
    if (!running) return;
    const detection: TrafficDetection = {
      stop: { active: stop.value, score: stopScore },
      trafficLight: latestLight ?? (cocoLight.value ? { score: cocoLightScore } : null),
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
    read: (detector, now) => detector.detectForVideo(video, now).detections,
    onState,
    onDetections: (detections) => {
      const nextStop = bestScore(detections, "stop sign", COCO_THRESHOLD);
      const nextLight = bestScore(detections, "traffic light", COCO_THRESHOLD);
      stopScore = stop.update(nextStop > 0) ? (nextStop || stopScore) : 0;
      cocoLightScore = cocoLight.update(nextLight > 0) ? (nextLight || cocoLightScore) : 0;
      publish();
    },
    onClear: () => {
      stop.clear();
      cocoLight.clear();
      stopScore = 0;
      cocoLightScore = 0;
      publish();
    },
  });
  const crossingFrame = modelFrame(video);
  const crossingAnalysis = startFrameAnalysis(video, {
    // MediaPipe instances load the runtime through a shared browser global.
    startAfter: standardAnalysis.loaded,
    load: () => loadDetector(CROSSING_MODEL_URL, [CROSSING_LABEL], CROSSING_THRESHOLD, 3),
    intervalMs: 1000 / 3,
    read: (detector, now) => detector.detectForVideo(crossingFrame(), now).detections,
    onState: onCrossingState,
    onDetections: (detections) => {
      const image = modelImageBounds(video);
      const nearby = detections.filter(({ boundingBox }) => isNearbyCrossing(boundingBox, image));
      crossing.update(bestScore(nearby, CROSSING_LABEL, CROSSING_THRESHOLD) > 0);
      publish();
    },
    onClear: () => {
      crossing.clear();
      publish();
    },
  });

  const lightFrame = modelFrame(video);
  const lightAnalysis = startFrameAnalysis<LightCandidate[]>(video, {
    startAfter: crossingAnalysis.loaded,
    load: () => loadDetector(LIGHT_MODEL_URL, LIGHT_LABELS, LIGHT_THRESHOLD, 12),
    intervalMs: 200,
    fallback: readLights,
    read: (detector, now) => modelLightCandidates(detector.detectForVideo(lightFrame(), now).detections, modelImageBounds(video)),
    onState: onLightState,
    onDetections: (lights) => {
      const candidate = selectTrafficLight(lights);
      const presence = light.update(lights.length > 0);
      // An explicitly ambiguous colour or multiple lights must never carry an earlier colour forward.
      if (lights.length && !candidate?.color) trackLight.reset();
      const reading = trackLight(candidate?.color ? candidate : undefined);
      const score = Math.max(0, ...lights.map((light) => light.score));
      latestLight = reading ?? (presence ? { score: score || latestLight?.score || COCO_THRESHOLD } : null);
      publish();
    },
    onClear: () => {
      light.clear();
      trackLight.reset();
      latestLight = null;
      publish();
    },
  });

  return () => {
    running = false;
    lightAnalysis.stop();
    crossingAnalysis.stop();
    standardAnalysis.stop();
    onChange(emptyTrafficDetection());
  };
}
