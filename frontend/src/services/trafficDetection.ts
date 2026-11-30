import { emptyTrafficDetection, type TrafficDetection } from "./trafficVision";

export type TrafficDetectorState = "loading" | "ready" | "unavailable";
interface Detection {
  categories: { categoryName: string; score: number }[];
}
interface Detector {
  detectForVideo(video: HTMLVideoElement, timestamp: number): { detections: Detection[] };
  close(): void;
}

const VISION_ROOT = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";
const FRAME_INTERVAL_MS = 200;
const SCORE_THRESHOLD = 0.4;

async function loadDetector(): Promise<Detector> {
  const vision = await import(/* @vite-ignore */ `${VISION_ROOT}/vision_bundle.mjs`) as {
    FilesetResolver: { forVisionTasks(path: string): Promise<unknown> };
    ObjectDetector: { createFromOptions(files: unknown, options: object): Promise<Detector> };
  };
  const files = await vision.FilesetResolver.forVisionTasks(`${VISION_ROOT}/wasm`);
  return vision.ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
    runningMode: "VIDEO",
    categoryAllowlist: ["stop sign", "traffic light"],
    scoreThreshold: SCORE_THRESHOLD,
    maxResults: 8,
  });
}

class StableValue<T> {
  value: T;
  private candidate: T;
  private frames = 0;
  constructor(private empty: T) { this.value = this.candidate = empty; }
  update(next: T) {
    this.frames = next === this.candidate ? this.frames + 1 : 1;
    this.candidate = next;
    if (this.frames >= 2) this.value = next;
    return this.value;
  }
  clear() { this.value = this.candidate = this.empty; this.frames = 0; }
}

export function startTrafficDetection(video: HTMLVideoElement, {
  onChange, onState,
}: {
  onChange: (detection: TrafficDetection) => void;
  onState: (state: TrafficDetectorState) => void;
}): () => void {
  let running = true, detector: Detector | null = null;
  let animation: number | undefined, analysing = false;
  let lastTime = -1, lastFrameAt = performance.now(), lastAnalysis = -Infinity;
  let lastReport = -Infinity, lastPayload = "";
  let confirmedStopScore = 0, confirmedLightScore = 0;
  const stop = new StableValue(false);
  const light = new StableValue(false);

  function publish(detection: TrafficDetection, force = false) {
    const payload = JSON.stringify(detection), now = performance.now();
    if (force || payload !== lastPayload || now - lastReport >= 500) {
      lastReport = now; lastPayload = payload;
      onChange(detection);
    }
  }
  function clear() {
    stop.clear(); light.clear();
    confirmedStopScore = confirmedLightScore = 0;
    publish(emptyTrafficDetection());
  }
  function closeDetector() { detector?.close(); detector = null; }
  function fail() {
    if (!running) return;
    running = false;
    window.clearTimeout(loadTimeout);
    window.clearInterval(freshness);
    if (animation !== undefined) window.cancelAnimationFrame(animation);
    if (!analysing) closeDetector();
    clear();
    onState("unavailable");
  }
  function schedule() {
    if (running) animation = window.requestAnimationFrame(() => { void analyse(); });
  }
  async function analyse() {
    const now = performance.now();
    if (!running || !detector) return;
    if (video.readyState < 2 || video.currentTime === lastTime || now - lastAnalysis < FRAME_INTERVAL_MS) {
      schedule(); return;
    }
    lastTime = video.currentTime; lastAnalysis = lastFrameAt = now; analysing = true;
    try {
      // Inference runs on the Camera device; no frames are uploaded to a recognition API.
      const result = detector.detectForVideo(video, now);
      if (!running) return;
      if (document.hidden || performance.now() - now > 1000) { clear(); return; }
      let stopScore = 0, lightScore = 0;
      for (const detection of result.detections) for (const category of detection.categories) {
        if (!Number.isFinite(category.score) || category.score < SCORE_THRESHOLD || category.score > 1) continue;
        if (category.categoryName === "stop sign") stopScore = Math.max(stopScore, category.score);
        if (category.categoryName === "traffic light") lightScore = Math.max(lightScore, category.score);
      }
      const stopActive = stop.update(stopScore >= SCORE_THRESHOLD);
      const lightActive = light.update(lightScore >= SCORE_THRESHOLD);
      if (stopScore >= SCORE_THRESHOLD) confirmedStopScore = stopScore;
      if (lightScore >= SCORE_THRESHOLD) confirmedLightScore = lightScore;
      if (!stopActive) confirmedStopScore = 0;
      if (!lightActive) confirmedLightScore = 0;
      const state: TrafficDetection = {
        stop: { active: stopActive, score: stopActive ? confirmedStopScore : 0 },
        trafficLight: lightActive ? { score: confirmedLightScore } : null,
        crossing: { sign: false, stripes: false },
      };
      publish(state);
    } catch { fail(); }
    finally { analysing = false; if (!running) closeDetector(); schedule(); }
  }

  onState("loading");
  publish(emptyTrafficDetection(), true);
  const freshness = window.setInterval(() => {
    if (performance.now() - lastFrameAt > 1000 || document.hidden) clear();
  }, 250);
  const loadTimeout = window.setTimeout(fail, 30_000);
  void loadDetector().then((next) => {
    if (!running) { next.close(); return; }
    detector = next;
    window.clearTimeout(loadTimeout);
    onState("ready"); schedule();
  }).catch(fail);

  return () => {
    running = false;
    window.clearTimeout(loadTimeout); window.clearInterval(freshness);
    if (animation !== undefined) window.cancelAnimationFrame(animation);
    if (!analysing) closeDetector();
    clear();
  };
}
