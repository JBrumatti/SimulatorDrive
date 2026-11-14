export const SESSION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const ROLE_LABELS = { driver: "Driver", camera: "Camera" } as const;
export type Role = keyof typeof ROLE_LABELS;

export interface SessionStatus {
  type: "status";
  driverConnected: boolean;
  cameraConnected: boolean;
  cameraStreaming: boolean;
  pairId: string | null;
  armId?: string;
  robot: { mode: "simulated"; left: number; right: number; stopReason: string | null };
}

export type StopReason = "operator" | "input-unavailable";

export type ControlCommand =
  | { type: "arm"; control: "tilt" }
  | { type: "drive"; armId: string; seq: number; throttle: number; steering: number }
  | { type: "stop"; reason: StopReason };

interface SessionError {
  type: "error";
  code: string;
  recoverable: boolean;
  command?: string;
}

export type RotationRate = Record<"alpha" | "beta" | "gamma", number | null>;

export interface MotionAck {
  type: "motion-ack";
  seq: number;
  received: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStatus(message: Record<string, unknown>): message is SessionStatus & Record<string, unknown> {
  const { robot } = message;
  return message.type === "status"
    && typeof message.driverConnected === "boolean"
    && typeof message.cameraConnected === "boolean"
    && typeof message.cameraStreaming === "boolean"
    && (typeof message.pairId === "string" || message.pairId === null)
    && (message.armId === undefined || typeof message.armId === "string")
    && isRecord(robot)
    && robot.mode === "simulated"
    && typeof robot.left === "number"
    && typeof robot.right === "number"
    && (typeof robot.stopReason === "string" || robot.stopReason === null);
}

export function parseServerMessage(data: string): SessionStatus | SessionError | MotionAck | null {
  try {
    const message: unknown = JSON.parse(data);
    if (!isRecord(message)) return null;
    if (isStatus(message)) return message;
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
  } catch {
    return null;
  }
  return null;
}
