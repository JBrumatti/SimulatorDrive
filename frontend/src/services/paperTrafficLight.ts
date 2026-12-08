import type { TrafficLightBox, TrafficLightColor } from "./trafficVision";

// Detects a printed three-lamp traffic light: one lit lamp inside a dark housing,
// the other two lamps dark, the housing surrounded by lighter paper.
// Pure function over pixels so the same code runs in the browser and in tools/semaforos.

export interface PaperLight {
  color: TrafficLightColor;
  box: TrafficLightBox;
  size: number;
  score: number;
}

interface Pixels { data: Uint8ClampedArray; width: number; height: number }

// Index is the lamp position: top (or left), middle, bottom (or right).
const LAMPS: TrafficLightColor[] = ["red", "yellow", "green"];
// Lamp spacing over the measured lamp size; blur makes small lamps look larger.
const SPACINGS = [0.95, 1.1, 1.25, 1.4, 1.55];
const ANGLES = [0, -0.17, 0.17];
const MIN_LAMP_PIXELS = 5;

function whiteBalance(data: Uint8ClampedArray, luma: Float32Array): { gains: number[]; white: number } {
  const histogram = new Uint32Array(256);
  for (const value of luma) histogram[Math.min(255, value | 0)]++;
  let level = 255;
  for (let seen = 0, target = luma.length * 0.03; level > 0; level--) {
    seen += histogram[level];
    if (seen >= target) break;
  }
  const sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < luma.length; i++) {
    if (luma[i] < level) continue;
    sum[0] += data[i * 4];
    sum[1] += data[i * 4 + 1];
    sum[2] += data[i * 4 + 2];
    count++;
  }
  const mean = sum.map((value) => value / Math.max(1, count));
  const top = Math.max(...mean);
  // Only treat the brightest area as paper when it is roughly neutral.
  if (!count || top <= 0 || (top - Math.min(...mean)) / top > 0.35) return { gains: [1, 1, 1], white: Math.max(40, level) };
  const average = (mean[0] + mean[1] + mean[2]) / 3;
  const gains = mean.map((value) => Math.min(1.45, Math.max(0.7, average / Math.max(1, value))));
  return { gains, white: Math.max(40, average) };
}

function lampClass(r: number, g: number, b: number, white: number): number {
  const value = Math.max(r, g, b);
  const chroma = value - Math.min(r, g, b);
  if (value < 0.4 * white || chroma < 0.38 * value || chroma < 0.16 * white) return 0;
  let hue = 60 * (value === r ? (g - b) / chroma : value === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma);
  if (hue < 0) hue += 360;
  if (hue <= 22 || hue >= 320) return 1;
  if (hue >= 28 && hue <= 72) return 2;
  if (hue >= 78 && hue <= 190) return 3;
  return 0;
}

// `reject` receives the reason each candidate lamp or hypothesis fails; used by tools/semaforos.
export function detectPaperTrafficLights({ data, width, height }: Pixels, reject?: (reason: string) => void): PaperLight[] {
  const total = width * height;
  if (width < 16 || height < 16) return [];
  const rawLuma = new Float32Array(total);
  for (let i = 0; i < total; i++) rawLuma[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const { gains, white } = whiteBalance(data, rawLuma);

  const luma = new Float32Array(total);
  const values = new Float32Array(total);
  const classes = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const r = data[i * 4] * gains[0];
    const g = data[i * 4 + 1] * gains[1];
    const b = data[i * 4 + 2] * gains[2];
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    values[i] = Math.max(r, g, b);
    classes[i] = lampClass(r, g, b, white);
  }

  const at = (x: number, y: number) => {
    // Continuous coordinates: pixel i covers [i, i + 1).
    const px = Math.floor(x);
    const py = Math.floor(y);
    return px < 0 || py < 0 || px >= width || py >= height ? -1 : py * width + px;
  };
  const isDark = (index: number, litValue: number) => index >= 0 && values[index] <= 0.6 * litValue && luma[index] <= 0.5 * white;
  const isPaper = (index: number) => index >= 0 && classes[index] === 0 && luma[index] >= 0.55 * white;

  // An unlit lamp may be grey or a dark tint of its colour: compare it with the lit lamp.
  function unlitLamp(x: number, y: number, radius: number, litValue: number): boolean {
    let bright = 0;
    let sum = 0;
    let count = 0;
    const reach = Math.ceil(radius);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const index = at(x + dx, y + dy);
        if (index < 0) return false;
        count++;
        sum += values[index];
        if (values[index] > 0.75 * litValue && values[index] > 0.5 * white) bright++;
      }
    }
    return count > 0 && bright <= 0.15 * count && (sum / count <= 0.6 * litValue || sum / count <= 0.42 * white);
  }

  const labels = new Int32Array(total);
  const stack = new Int32Array(total);
  const found: PaperLight[] = [];
  let label = 0;
  for (let start = 0; start < total; start++) {
    const lamp = classes[start];
    if (!lamp || labels[start]) continue;
    label++;
    let size = 0;
    let valueSum = 0;
    let valuePeak = 0;
    let top = 0;
    let minX = width, maxX = 0, minY = height, maxY = 0;
    labels[start] = label;
    stack[top++] = start;
    while (top) {
      const index = stack[--top];
      const x = index % width;
      const y = (index - x) / width;
      size++;
      valueSum += values[index];
      if (values[index] > valuePeak) valuePeak = values[index];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const neighbours = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1,
        y > 0 ? index - width : -1, y < height - 1 ? index + width : -1];
      for (const next of neighbours) {
        if (next >= 0 && !labels[next] && classes[next] === lamp) {
          labels[next] = label;
          stack[top++] = next;
        }
      }
    }

    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    if (size < MIN_LAMP_PIXELS) continue;
    if (w < 2 || h < 2 || Math.max(w, h) > 1.7 * Math.min(w, h)) {
      reject?.("forma");
      continue;
    }
    const fill = size / (w * h);
    // Round lamps fill about 79% of their box; squares and rectangles fill almost all of it.
    if (fill < 0.45 || (size >= 40 && fill > 0.88) || (size >= 16 && fill > 0.93) || Math.max(w, h) > 0.4 * Math.min(width, height)) {
      reject?.("preenchimento");
      continue;
    }
    const light = matchHousing(lamp - 1, (minX + maxX + 1) / 2, (minY + maxY + 1) / 2, w, h, fill, Math.max(valueSum / size, 0.85 * valuePeak), valuePeak);
    if (light) found.push(light);
  }

  function matchHousing(position: number, cx: number, cy: number, w: number, h: number, fill: number, litValue: number, litPeak: number): PaperLight | undefined {
    for (const vertical of [true, false]) {
      const along = vertical ? h : w;
      const across = vertical ? w : h;
      for (const angle of ANGLES) {
        const ux = vertical ? -Math.sin(angle) : Math.cos(angle);
        const uy = vertical ? Math.cos(angle) : Math.sin(angle);
        const px = -uy;
        const py = ux;
        for (const spacing of SPACINGS) {
          const step = spacing * along;
          const centres = [0, 1, 2].map((j) => [cx + (j - position) * step * ux, cy + (j - position) * step * uy]);
          const radius = Math.max(0.8, 0.25 * Math.min(w, h));
          if (!centres.every(([x, y], j) => j === position || unlitLamp(x, y, radius, litValue))) {
            reject?.("apagadas");
            continue;
          }

          // No other lit lamp anywhere along the housing, whatever its spacing.
          let clear = true;
          for (const direction of [-1, 1]) {
            const lamps = direction < 0 ? position : 2 - position;
            for (let t = 0.75 * along; clear && t <= lamps * step + 0.3 * along; t += 1) {
              for (const offset of [-0.25, 0, 0.25]) {
                const index = at(cx + direction * t * ux + offset * across * px, cy + direction * t * uy + offset * across * py);
                if (index >= 0 && classes[index] && values[index] > 0.5 * white && values[index] > 0.5 * litPeak) clear = false;
              }
            }
          }
          if (!clear) {
            reject?.("outra acesa");
            continue;
          }

          // Housing: dark between the lamps and beside the lit one. The lamp's blurred
          // halo can cover a thin border, so look for the darkest point on each side.
          const gaps = [0, 1].map((j) => [(centres[j][0] + centres[j + 1][0]) / 2, (centres[j][1] + centres[j + 1][1]) / 2]);
          if (!gaps.every(([x, y]) => isDark(at(x, y), litValue))) {
            reject?.("caixa entre lâmpadas");
            continue;
          }
          const darkSides = [-1, 1].filter((sign) => {
            for (let t = 0.5 * across; t <= 0.8 * across; t += 0.5) {
              if (isDark(at(cx + sign * t * px, cy + sign * t * py), litValue)) return true;
            }
            return false;
          }).length;
          if (darkSides < 1) {
            reject?.("caixa lateral");
            continue;
          }

          // Paper around the housing.
          const outside = 1.15 * Math.max(across, along * 0.9);
          const paper = [
            ...centres.flatMap(([x, y]) => [[x + px * outside, y + py * outside], [x - px * outside, y - py * outside]]),
            [centres[0][0] - ux * outside, centres[0][1] - uy * outside],
            [centres[2][0] + ux * outside, centres[2][1] + uy * outside],
          ];
          const bright = paper.filter(([x, y]) => isPaper(at(x, y))).length;
          if (bright < 6) {
            reject?.("papel");
            continue;
          }

          const pad = 0.7 * Math.max(along, across);
          const xs = centres.map(([x]) => x);
          const ys = centres.map(([, y]) => y);
          const left = Math.max(0, Math.min(...xs) - pad);
          const right = Math.min(width, Math.max(...xs) + pad);
          const upper = Math.max(0, Math.min(...ys) - pad);
          const lower = Math.min(height, Math.max(...ys) + pad);
          return {
            color: LAMPS[position],
            box: { x: left / width, y: upper / height, width: (right - left) / width, height: (lower - upper) / height },
            size: Math.min(1, Math.max(right - left, lower - upper) / Math.min(width, height)),
            score: Math.min(1, 0.4 + 0.3 * Math.min(1, fill / 0.785) + 0.3 * (bright - 6) / 2),
          };
        }
      }
    }
  }

  return found;
}
