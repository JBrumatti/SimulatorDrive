import { TRAFFIC_LIGHT_COLORS, type TrafficLightBox, type TrafficLightColor, type TrafficLightReading } from "./trafficVision";

export interface LightCandidate {
  box: TrafficLightBox;
  size: number;
  score: number;
}

const MAX_CROP_SIDE = 64;

export function selectTrafficLight(candidates: LightCandidate[]): LightCandidate | undefined {
  // Keep the approach window aligned with the backend's check on the report.
  const ahead = candidates.filter(({ box }) => {
    const x = box.x + box.width / 2;
    return x >= 0.25 && x <= 0.75 && box.y + box.height / 2 <= 0.75;
  });
  if (ahead.length === 1) return ahead[0];
  if (candidates.length === 1) return candidates[0];
}

function pixelColor(r: number, g: number, b: number): TrafficLightColor | undefined {
  const value = Math.max(r, g, b);
  const chroma = value - Math.min(r, g, b);
  if (value < 135 || chroma < 0.40 * value) return;
  const hue = 60 * (value === r ? (g - b) / chroma : value === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma);
  if (hue >= -24 && hue <= 18) return "red";
  if (hue >= 24 && hue <= 69) return "yellow";
  if (hue >= 82 && hue <= 175) return "green";
}

export function classifyTrafficLight({ data, width, height }: ImageData): TrafficLightColor | null {
  const vertical = height >= width;
  const axis = vertical ? height : width;
  const crossAxis = vertical ? width : height;
  if (axis < 14 || crossAxis < 6) return null;

  const counts = { red: 0, yellow: 0, green: 0 };
  const positions = { red: 0, yellow: 0, green: 0 };
  const crossMargin = Math.floor(crossAxis * 0.14);
  for (let across = crossMargin; across < crossAxis - crossMargin; across++) {
    for (let along = 0; along < axis; along++) {
      const offset = (vertical ? along * width + across : across * width + along) * 4;
      const color = pixelColor(data[offset], data[offset + 1], data[offset + 2]);
      if (color) {
        counts[color]++;
        positions[color] += (along + 0.5) / axis;
      }
    }
  }

  const minimum = Math.max(4, Math.ceil(axis * (crossAxis - 2 * crossMargin) * 0.016));
  const colors = TRAFFIC_LIGHT_COLORS.filter((color) => counts[color] >= minimum);
  if (colors.length !== 1) return null;
  const [color] = colors;
  const position = positions[color] / counts[color];
  const inLamp = {
    red: position >= 0.06 && position <= 0.40,
    yellow: position >= 0.33 && position <= 0.67,
    green: position >= 0.60 && position <= 0.94,
  };
  return inLamp[color] ? color : null;
}

function overlaps(a: TrafficLightBox, b: TrafficLightBox): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 && width * height >= 0.55 * Math.min(a.width * a.height, b.width * b.height);
}

export function trackTrafficLight(video: HTMLVideoElement) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let box: TrafficLightBox | undefined;
  let trackId = 0;
  let previous: TrafficLightColor | null = null;

  function read({ x, y, width, height }: TrafficLightBox): TrafficLightColor | null {
    if (!context) return null;
    const cropWidth = width * video.videoWidth;
    const cropHeight = height * video.videoHeight;
    if (cropWidth < 6 || cropHeight < 6) return null;
    const scale = Math.min(1, MAX_CROP_SIDE / Math.max(cropWidth, cropHeight));
    const outputWidth = Math.round(cropWidth * scale);
    const outputHeight = Math.round(cropHeight * scale);
    if (canvas.width !== outputWidth) canvas.width = outputWidth;
    if (canvas.height !== outputHeight) canvas.height = outputHeight;
    context.drawImage(video, x * video.videoWidth, y * video.videoHeight, cropWidth, cropHeight,
      0, 0, outputWidth, outputHeight);
    return classifyTrafficLight(context.getImageData(0, 0, outputWidth, outputHeight));
  }

  return (candidate?: LightCandidate): TrafficLightReading | null => {
    if (!candidate) {
      previous = null;
      return null;
    }
    if (!box || !overlaps(box, candidate.box)) {
      trackId++;
      previous = null;
    }
    box = candidate.box;
    const color = read(box);
    const stable = color !== null && color === previous;
    previous = color;
    return stable ? { color, box, size: candidate.size, trackId } : null;
  };
}
