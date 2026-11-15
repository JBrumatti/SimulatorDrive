import { useEffect, useRef, useState } from "react";
import type { ControlCommand, InputLoss, SessionStatus, StopReason } from "../services/protocol";
import { requestTiltAccess } from "../services/sensors";
import {
  currentLandscape, DRIVE_INTERVAL_MS, MAX_READING_AGE_MS, tiltAxes, type TiltReading,
} from "../services/tilt";

type DriveState =
  | { phase: "idle" }
  | { phase: "arming"; armId: string | null; seq: number }
  | { phase: "armed"; armId: string; seq: number }
  | { phase: "stopping"; reason: StopReason; awaitingArm: boolean };

const ACCESS_ERRORS = {
  denied: "Permissão de orientação recusada pelo navegador.",
  "secure-context-required": "Abre a app por HTTPS para usar a inclinação.",
  unsupported: "Este navegador não disponibiliza a orientação do celular.",
};

export function useTiltDrive(send: (command: ControlCommand) => boolean) {
  const drive = useRef<DriveState>({ phase: "idle" });
  const capture = useRef<AbortController | null>(null);
  const reading = useRef<TiltReading | null>(null);
  const neutral = useRef<TiltReading | null>(null);
  const [phase, setPhase] = useState<DriveState["phase"]>("idle");
  const [input, setInput] = useState<"off" | "requesting" | "on">("off");
  const [error, setError] = useState<string | null>(null);
  const [hasReading, setHasReading] = useState(false);
  const [calibrated, setCalibrated] = useState(false);
  const [centered, setCentered] = useState(false);

  useEffect(() => () => capture.current?.abort(), []);

  function transition(next: DriveState) {
    drive.current = next;
    setPhase(next.phase);
  }

  function reset() {
    capture.current?.abort();
    capture.current = null;
    reading.current = null;
    neutral.current = null;
    transition({ phase: "idle" });
    setHasReading(false);
    setCalibrated(false);
    setCentered(false);
    setInput("off");
    setError(null);
  }

  function receiveStatus(status: SessionStatus) {
    const state = drive.current;
    const { phase } = status.robot;
    if (phase === "unconfirmed" || phase === "unavailable") {
      if (state.phase !== "idle") transition({ phase: "idle" });
      return;
    }
    if (state.phase === "arming") {
      if (phase === "arming" && status.armId && state.armId === null) {
        state.armId = status.armId;
        tick();
      } else if (phase === "armed" && status.armId && status.armId === state.armId) {
        transition({ phase: "armed", armId: status.armId, seq: state.seq });
        tick();
      } else if (state.armId && !status.armId) {
        transition({ phase: "idle" });
      }
    } else if (state.phase === "armed" && status.armId !== state.armId) {
      transition({ phase: "idle" });
    } else if (state.phase === "stopping") {
      if (status.armId || phase === "stopping") {
        state.awaitingArm = false;
      } else if (phase === "idle" && (!state.awaitingArm || status.robot.stopReason === state.reason)) {
        transition({ phase: "idle" });
      }
    }
  }

  function rejectArm(code: string) {
    if (drive.current.phase === "arming") {
      transition({ phase: "idle" });
      const messages: Record<string, string> = {
        "https-required": "Abre a app por HTTPS para armar o Thymio.",
      };
      setError(messages[code] ?? "O servidor recusou a autorização de marcha.");
    }
    if (drive.current.phase === "stopping") drive.current.awaitingArm = false;
  }

  function rejectStop() {
    if (drive.current.phase === "stopping") transition({ phase: "idle" });
  }

  function requestStop(inputCause?: InputLoss) {
    const state = drive.current;
    if (state.phase === "stopping") return;
    const command: ControlCommand = inputCause
      ? { type: "stop", reason: "input-unavailable", inputCause }
      : { type: "stop", reason: "operator" };
    transition({ phase: "stopping", reason: command.reason, awaitingArm: state.phase === "arming" && !state.armId });
    if (!send(command)) transition({ phase: "idle" });
  }

  function loseInput(cause: InputLoss) {
    reading.current = null;
    setHasReading(false);
    setCentered(false);
    if (cause === "orientation-changed") {
      neutral.current = null;
      setCalibrated(false);
    }
    if (drive.current.phase === "armed" || drive.current.phase === "arming") {
      requestStop(cause);
    }
  }

  function freshReading() {
    const sample = reading.current;
    if (!sample || document.hidden || sample.landscape !== currentLandscape()) return null;
    return performance.now() - sample.at < MAX_READING_AGE_MS ? sample : null;
  }

  function tick() {
    const sample = freshReading();
    const origin = neutral.current;
    if (!sample) {
      if (reading.current || drive.current.phase === "armed" || drive.current.phase === "arming") {
        if (document.hidden) loseInput("page-hidden");
        else if (origin && origin.landscape !== currentLandscape()) loseInput("orientation-changed");
        else loseInput("reading-expired");
      }
      return;
    }
    if (!origin) return;

    const axes = tiltAxes(sample, origin);
    if (!axes) {
      loseInput("orientation-changed");
      return;
    }
    const centered = axes.throttle === 0 && axes.steering === 0;
    setCentered(centered);
    const state = drive.current;
    if ((state.phase === "armed" || (state.phase === "arming" && centered)) && state.armId
      && send({ type: "drive", armId: state.armId, seq: state.seq, ...axes })) {
      state.seq += 1;
    }
  }

  async function activate() {
    if (capture.current || document.hidden) return;
    const controller = new AbortController();
    capture.current = controller;
    const { signal } = controller;
    setInput("requesting");
    setError(null);

    const access = await requestTiltAccess();
    if (signal.aborted) return;
    if (access !== "granted") {
      reset();
      setError(ACCESS_ERRORS[access]);
      return;
    }

    const onOrientationChange = () => {
      const previous = neutral.current ?? reading.current;
      if (previous && previous.landscape !== currentLandscape()) loseInput("orientation-changed");
    };
    window.screen.orientation?.addEventListener("change", onOrientationChange, { signal });
    window.addEventListener("orientationchange", onOrientationChange, { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) loseInput("page-hidden");
    }, { signal });
    window.addEventListener("pagehide", () => loseInput("page-hidden"), { signal });
    window.addEventListener("deviceorientation", ({ beta, gamma }) => {
      if (document.hidden) return;
      onOrientationChange();
      const landscape = currentLandscape();
      if (!landscape) return;
      // One incomplete event does not invalidate the last valid sample.
      // Its original timestamp still controls when the input expires.
      if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
      const now = performance.now();
      if (reading.current && now - reading.current.at >= MAX_READING_AGE_MS) loseInput("reading-expired");
      if (!reading.current) setHasReading(true);
      reading.current = { beta, gamma, landscape, at: now };
    }, { signal });
    const timer = window.setInterval(tick, DRIVE_INTERVAL_MS);
    signal.addEventListener("abort", () => window.clearInterval(timer), { once: true });
    setInput("on");
  }

  function calibrate() {
    const sample = freshReading();
    if (!sample || drive.current.phase !== "idle") return;
    neutral.current = sample;
    setCalibrated(true);
    setCentered(true);
  }

  function arm() {
    const sample = freshReading();
    if (!sample || !neutral.current || drive.current.phase !== "idle") return;
    setError(null);
    const axes = tiltAxes(sample, neutral.current);
    if (axes?.throttle === 0 && axes.steering === 0 && send({ type: "arm", control: "tilt" })) {
      transition({ phase: "arming", armId: null, seq: 0 });
    }
  }

  return {
    phase, input, error, hasReading, calibrated, centered,
    activate, calibrate, arm, stop: () => requestStop(), reset, receiveStatus, rejectArm, rejectStop,
  };
}

export type TiltDrive = ReturnType<typeof useTiltDrive>;
