export interface StopDetection {
  active: boolean;
  score: number;
}

export type StopDetectorState = "loading" | "ready" | "unavailable";

interface DetectionResult {
  detections: { categories: { categoryName: string; score: number }[] }[];
}

export interface StopDetector {
  detectForVideo(video: HTMLVideoElement, timestamp: number): DetectionResult | Promise<DetectionResult>;
  close(): void;
}

const VISION_ROOT = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";
const SCORE_THRESHOLD = 0.6;
const FRAME_INTERVAL_MS = 200;
const LOAD_TIMEOUT_MS = 30_000;

async function loadDetector(): Promise<StopDetector> {
  const moduleUrl = `${VISION_ROOT}/vision_bundle.mjs`;
  const vision = await import(/* @vite-ignore */ moduleUrl) as {
    FilesetResolver: { forVisionTasks(path: string): Promise<unknown> };
    ObjectDetector: { createFromOptions(files: unknown, options: object): Promise<StopDetector> };
  };
  const files = await vision.FilesetResolver.forVisionTasks(`${VISION_ROOT}/wasm`);
  return vision.ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
    runningMode: "VIDEO",
    categoryAllowlist: ["stop sign"],
    scoreThreshold: SCORE_THRESHOLD,
    maxResults: 1,
  });
}

export function startStopDetection(video: HTMLVideoElement, {
  onChange, onState,
}: {
  onChange: (detection: StopDetection) => void;
  onState: (state: StopDetectorState) => void;
}, createDetector: () => Promise<StopDetector> = loadDetector): () => void {
  let running = true;
  let detector: StopDetector | null = null;
  let frame: number | undefined;
  let analysing = false;
  let lastTime = -1;
  let lastAnalysis = -Infinity;
  let positiveFrames = 0;
  let negativeFrames = 0;
  let detected = false;

  function clearDetection() {
    positiveFrames = negativeFrames = 0;
    detected = false;
    onChange({ active: false, score: 0 });
  }

  function closeDetector() {
    detector?.close();
    detector = null;
  }

  function fail() {
    if (!running) return;
    running = false;
    window.clearTimeout(loadTimeout);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    if (!analysing) closeDetector();
    clearDetection();
    onState("unavailable");
  }

  function schedule() {
    if (running) frame = window.requestAnimationFrame(() => { void analyse(); });
  }

  async function analyse() {
    const now = performance.now();
    if (!running || !detector) return;
    if (video.readyState < 2 || video.currentTime === lastTime || now - lastAnalysis < FRAME_INTERVAL_MS) {
      schedule();
      return;
    }
    lastTime = video.currentTime;
    lastAnalysis = now;
    analysing = true;
    try {
      const result = await detector.detectForVideo(video, now);
      if (!running) return;
      let score = 0;
      for (const detection of result.detections) {
        for (const category of detection.categories) {
          if (category.categoryName === "stop sign" && Number.isFinite(category.score)
            && category.score >= 0 && category.score <= 1) {
            score = Math.max(score, category.score);
          }
        }
      }
      if (score >= SCORE_THRESHOLD && score <= 1) {
        positiveFrames += 1;
        negativeFrames = 0;
        if (!detected && positiveFrames >= 2) {
          detected = true;
          onChange({ active: true, score });
        }
      } else {
        negativeFrames += 1;
        positiveFrames = 0;
        if (detected && negativeFrames >= 2) clearDetection();
      }
    } catch {
      fail();
    } finally {
      analysing = false;
      if (!running) closeDetector();
      schedule();
    }
  }

  onState("loading");
  clearDetection();
  const loadTimeout = window.setTimeout(fail, LOAD_TIMEOUT_MS);
  void createDetector().then((next) => {
    if (!running) {
      next.close();
      return;
    }
    window.clearTimeout(loadTimeout);
    detector = next;
    onState("ready");
    schedule();
  }).catch(fail);

  return () => {
    running = false;
    window.clearTimeout(loadTimeout);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    if (!analysing) closeDetector();
    clearDetection();
  };
}
