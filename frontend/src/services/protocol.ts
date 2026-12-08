import { TRAFFIC_LIGHT_COLORS, type TrafficDetection, type TrafficLightColor } from "./trafficVision";

export type HornSound = "music" | "horn";
export type HighBeamState = "on" | "off" | "unsupported" | "failed";
export interface HighBeam { requested: boolean; state: HighBeamState }

export const SESSION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const ROLE_LABELS = { driver: "Driver", camera: "Camera" } as const;
export type Role = keyof typeof ROLE_LABELS;
export type TurnSignal = "off" | "left" | "right" | "both";

export interface StopAlert {
  label: "stop";
  score: number;
}

export type ReportTrafficDetection = (captureId: string, detection: TrafficDetection) => void;
export interface TrafficLightAlert { score: number; color?: TrafficLightColor }
export interface CrossingAlert { sign: boolean; stripes: boolean }

export interface SessionStatus {
  type: "status";
  driverConnected: boolean;
  cameraConnected: boolean;
  cameraStreaming: boolean;
  pairId: string | null;
  captureId: string | null;
  stopAlert: StopAlert | null;
  trafficLightAlert: TrafficLightAlert | null;
  trafficLightBlocked: boolean;
  crossingAlert: CrossingAlert | null;
  highBeam?: HighBeam;
  armId?: string;
  robot: {
    mode: "thymio";
    left: number | null;
    right: number | null;
    stopReason: string | null;
    phase: "unavailable" | "unconfirmed" | "idle" | "arming" | "armed" | "stopping";
    detail: string;
    turnSignal?: TurnSignal;
    turnSignalRequested?: TurnSignal;
    hornActive?: boolean;
    hornRequested?: boolean;
    hornError?: "sd-missing" | "unconfirmed" | null;
    hornSound?: HornSound | null;
  };
}

export interface SensorsMessage {
  type: "sensors";
  raw: number[] | null;
  percent: number[] | null;
  reference: number;
  ageMs: number | null;
  staleAfterMs: number;
}

export interface ReceivedSensors {
  message: SensorsMessage;
  receivedAt: number;
}

export type StopReason = "operator" | "input-unavailable";
export type InputLoss = "orientation-changed" | "reading-expired" | "page-hidden" | "focus-lost";

export type ControlCommand =
  | { type: "horn"; active: boolean; sound?: HornSound }
  | { type: "high-beam"; active: boolean }
  | { type: "turn-signal"; side: TurnSignal }
  | { type: "arm"; control: "pedals" }
  | { type: "drive"; armId: string; seq: number; throttle: number; steering: number }
  | { type: "stop"; reason: "operator" }
  | { type: "stop"; reason: "input-unavailable"; inputCause: InputLoss };

interface SessionError {
  type: "error";
  code: string;
  recoverable: boolean;
  command?: string;
}

export type RotationRate = Record<"alpha" | "beta" | "gamma", number | null>;
export type VideoPlayback = "playing" | "stalled" | "blocked" | "failed";
export type ReportPlayback = (pairId: string, state: VideoPlayback) => void;

export interface MotionAck {
  type: "motion-ack";
  seq: number;
  received: number;
}

export type Signal =
  | { type: "offer" | "answer"; pairId: string; sdp: string }
  | { type: "ice-candidate"; pairId: string; candidate: RTCIceCandidateInit };

type PreviewMessage =
  | { type: "preview-start" | "preview-stop"; previewId: string }
  | { type: "preview-signal"; signal: Signal };

export function toPreviewSignal({ type, pairId, ...payload }: Signal) {
  return { type: `preview-${type}`, previewId: pairId, ...payload };
}

export function fromPreviewSignal(message: Record<string, unknown>): Signal | null {
  const { type, previewId } = message;
  if (type !== "preview-offer" && type !== "preview-answer" && type !== "preview-ice-candidate") return null;
  return parseSignal({ ...message, type: type.slice("preview-".length), pairId: previewId });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isHighBeam(value: unknown): value is HighBeam {
  return isRecord(value) && typeof value.requested === "boolean"
    && ["on", "off", "unsupported", "failed"].includes(value.state as string);
}

function isStatus(message: Record<string, unknown>): message is SessionStatus & Record<string, unknown> {
  const { robot } = message;
  return message.type === "status"
    && typeof message.driverConnected === "boolean"
    && typeof message.cameraConnected === "boolean"
    && typeof message.cameraStreaming === "boolean"
    && (typeof message.pairId === "string" || message.pairId === null)
    && (message.captureId == null || typeof message.captureId === "string")
    && (message.stopAlert == null || isStopAlert(message.stopAlert))
    && (message.trafficLightAlert == null || isTrafficLightAlert(message.trafficLightAlert))
    && (message.trafficLightBlocked === undefined || typeof message.trafficLightBlocked === "boolean")
    && (message.crossingAlert == null || isCrossingAlert(message.crossingAlert))
    && (message.highBeam === undefined || isHighBeam(message.highBeam))
    && (message.armId === undefined || typeof message.armId === "string")
    && isRecord(robot)
    && robot.mode === "thymio"
    && (typeof robot.stopReason === "string" || robot.stopReason === null)
    && (typeof robot.left === "number" || robot.left === null)
    && (typeof robot.right === "number" || robot.right === null)
    && typeof robot.phase === "string"
    && ["idle", "arming", "armed", "stopping", "unconfirmed", "unavailable"].includes(robot.phase)
    && typeof robot.detail === "string"
    && (robot.turnSignal === undefined || ["off", "left", "right", "both"].includes(robot.turnSignal as string))
    && (robot.turnSignalRequested === undefined || ["off", "left", "right", "both"].includes(robot.turnSignalRequested as string))
    && (robot.hornActive === undefined || typeof robot.hornActive === "boolean")
    && (robot.hornRequested === undefined || typeof robot.hornRequested === "boolean")
    && (robot.hornError == null || ["sd-missing", "unconfirmed"].includes(robot.hornError as string))
    && (robot.hornSound == null || ["music", "horn"].includes(robot.hornSound as string));
}

function isStopAlert(value: unknown): value is StopAlert {
  return isRecord(value) && value.label === "stop"
    && typeof value.score === "number" && Number.isFinite(value.score)
    && value.score >= 0.4 && value.score <= 1;
}

function isTrafficLightAlert(value: unknown): value is TrafficLightAlert {
  return isRecord(value)
    && typeof value.score === "number" && Number.isFinite(value.score) && value.score >= 0.4 && value.score <= 1
    && (value.color === undefined || TRAFFIC_LIGHT_COLORS.some((color) => color === value.color));
}

function isCrossingAlert(value: unknown): value is CrossingAlert {
  return isRecord(value) && typeof value.sign === "boolean" && typeof value.stripes === "boolean";
}

function isSensors(message: Record<string, unknown>): message is SensorsMessage & Record<string, unknown> {
  if (message.type !== "sensors" || !Number.isInteger(message.reference)
    || (message.reference as number) < 1 || (message.reference as number) > 32767
    || message.staleAfterMs !== 1000) return false;
  if (message.raw === null || message.percent === null || message.ageMs === null) {
    return message.raw === null && message.percent === null && message.ageMs === null;
  }
  return typeof message.ageMs === "number" && Number.isFinite(message.ageMs) && message.ageMs >= 0
    && Array.isArray(message.raw) && message.raw.length === 7
    && message.raw.every((value) => Number.isInteger(value) && value >= 0 && value <= 32767)
    && Array.isArray(message.percent) && message.percent.length === 7
    && message.percent.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100);
}

function parseSignal(message: Record<string, unknown>): Signal | null {
  const { type, pairId, sdp, candidate } = message;
  if (typeof pairId !== "string" || !pairId) return null;
  if ((type === "offer" || type === "answer") && typeof sdp === "string" && sdp) {
    return { type, pairId, sdp };
  }
  if (type !== "ice-candidate" || !isRecord(candidate)) return null;
  const { candidate: value, sdpMid, sdpMLineIndex, usernameFragment } = candidate;
  if (typeof value !== "string"
    || (sdpMid != null && typeof sdpMid !== "string")
    || (sdpMLineIndex != null && (typeof sdpMLineIndex !== "number"
      || !Number.isInteger(sdpMLineIndex) || sdpMLineIndex < 0 || sdpMLineIndex > 65535))
    || (sdpMid == null && sdpMLineIndex == null)
    || (usernameFragment != null && typeof usernameFragment !== "string")) return null;
  return { type, pairId, candidate: { candidate: value, sdpMid, sdpMLineIndex, usernameFragment } };
}

export function parseServerMessage(data: string): SessionStatus | SessionError | MotionAck | Signal | PreviewMessage | SensorsMessage | null {
  try {
    const message: unknown = JSON.parse(data);
    if (!isRecord(message)) return null;
    if (isSensors(message)) return message;
    if (isStatus(message)) return { ...message, captureId: message.captureId ?? null, stopAlert: message.stopAlert ?? null,
      trafficLightAlert: message.trafficLightAlert ?? null, trafficLightBlocked: message.trafficLightBlocked ?? false,
      crossingAlert: message.crossingAlert ?? null };
    if (message.type === "motion-ack"
      && typeof message.seq === "number" && Number.isSafeInteger(message.seq) && message.seq >= 0
      && typeof message.received === "number" && Number.isSafeInteger(message.received) && message.received >= 1) {
      return { type: "motion-ack", seq: message.seq, received: message.received };
    }
    if (message.type === "error" && typeof message.code === "string") {
      return {
        type: "error",
        code: message.code,
        recoverable: message.recoverable === true,
        command: typeof message.command === "string" ? message.command : undefined,
      };
    }
    if ((message.type === "preview-start" || message.type === "preview-stop")
      && typeof message.previewId === "string" && message.previewId) {
      return { type: message.type, previewId: message.previewId };
    }
    const preview = fromPreviewSignal(message);
    return preview ? { type: "preview-signal", signal: preview } : parseSignal(message);
  } catch {
    return null;
  }
  return null;
}
