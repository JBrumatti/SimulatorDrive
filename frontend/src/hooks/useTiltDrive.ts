import { useEffect, useRef, useState } from "react";
import type { ControlCommand, InputLoss, SessionStatus, StopReason } from "../services/protocol";
import { PedalRamp, type Pedal } from "../services/pedals";
import { requestTiltAccess } from "../services/sensors";
import {
  currentLandscape, DRIVE_INTERVAL_MS, MAX_READING_AGE_MS, steeringAngle, tiltAxes, type TiltReading,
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
  const ramp = useRef(new PedalRamp());
  const [wheelAngle, setWheelAngle] = useState(0);
  const startingGesture = useRef<Pedal | null>(null);
  const heldPedals = useRef(new Set<Pedal>());
  const robotPhase = useRef<SessionStatus["robot"]["phase"]>("unavailable");
  const confirmedTargets = useRef<[number | null, number | null]>([null, null]);
  const forwardBlocked = useRef(false);
  const [pedals, setPedals] = useState(ramp.current.snapshot());
  const [phase, setPhase] = useState<DriveState["phase"]>("idle");
  const [input, setInput] = useState<"off" | "requesting" | "on">("off");
  const [error, setError] = useState<string | null>(null);
  const [hasReading, setHasReading] = useState(false);

  useEffect(() => () => {
    capture.current?.abort();
    ramp.current.stop();
    if (drive.current.phase === "armed" || drive.current.phase === "arming") {
      send({ type: "stop", reason: "input-unavailable", inputCause: "page-hidden" });
    }
  }, []);

  function publishPedals() {
    setPedals({ ...ramp.current.snapshot(),
      acceleratorHeld: ramp.current.acceleratorHeld || heldPedals.current.has("accelerator"),
      brakeHeld: ramp.current.brakeHeld || heldPedals.current.has("brake") });
  }

  function clearPedals() {
    startingGesture.current = null;
    heldPedals.current.clear();
    ramp.current.stop();
    publishPedals();
  }

  function wheelsStopped() {
    return confirmedTargets.current.every((target) => target === 0);
  }

  function steeringState(sample: TiltReading) {
    setWheelAngle(steeringAngle(sample));
    return tiltAxes(sample);
  }

  function pressPedal(pedal: Pedal) {
    const sample = freshReading();
    if (!sample || heldPedals.current.has(pedal)) return;
    const state = drive.current;
    if (state.phase !== "idle" && state.phase !== "arming" && state.phase !== "armed") return;
    if (pedal === "accelerator" && forwardBlocked.current) {
      const brakingReverse = (ramp.current.direction === -1 && ramp.current.magnitude > 0)
        || confirmedTargets.current.some((target) => target !== null && target < 0);
      if (!brakingReverse && !heldPedals.current.has("brake")) return;
    }
    heldPedals.current.add(pedal);
    if (state.phase === "idle") {
      if (heldPedals.current.size !== 1 || robotPhase.current !== "idle"
        || !ramp.current.canStart(wheelsStopped())) {
        publishPedals();
        return;
      }
      setError(null);
      if (send({ type: "arm", control: "pedals" })) {
        transition({ phase: "arming", armId: null, seq: 0 });
        heldPedals.current.add(pedal);
        startingGesture.current = pedal;
      }
    } else if (state.phase === "arming") {
      // A second gesture during authorization cancels the original start.
      startingGesture.current = null;
    } else if (heldPedals.current.size > 1) {
      ramp.current.press("accelerator", performance.now());
      ramp.current.press("brake", performance.now());
    } else {
      ramp.current.press(pedal, performance.now(), wheelsStopped());
    }
    publishPedals();
  }

  function releasePedal(pedal: Pedal) {
    heldPedals.current.delete(pedal);
    if (startingGesture.current === pedal) startingGesture.current = null;
    ramp.current.release(pedal, performance.now());
    publishPedals();
  }

  function transition(next: DriveState) {
    if (next.phase !== "armed") clearPedals();
    drive.current = next;
    setPhase(next.phase);
  }

  function reset() {
    capture.current?.abort();
    capture.current = null;
    reading.current = null;
    confirmedTargets.current = [null, null];
    forwardBlocked.current = false;
    robotPhase.current = "unavailable";
    ramp.current.direction = 1;
    transition({ phase: "idle" });
    setHasReading(false);
    setInput("off");
    setError(null);
  }

  function receiveStatus(status: SessionStatus) {
    confirmedTargets.current = [status.robot.left, status.robot.right];
    robotPhase.current = status.robot.phase;
    forwardBlocked.current = status.trafficLightBlocked;
    if (forwardBlocked.current && startingGesture.current === "accelerator") startingGesture.current = null;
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
        const sample = freshReading();
        const gesture = startingGesture.current;
        const continueGesture = gesture && heldPedals.current.size === 1
          && heldPedals.current.has(gesture) && sample;
        const stillHeld = new Set(heldPedals.current);
        clearPedals();
        transition({ phase: "armed", armId: status.armId, seq: state.seq });
        heldPedals.current = stillHeld;
        if (continueGesture) {
          ramp.current.press(gesture, performance.now(), wheelsStopped());
        } else if (stillHeld.size > 1) {
          ramp.current.press("accelerator", performance.now());
          ramp.current.press("brake", performance.now());
        }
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
        "https-required": "Abre a app por HTTPS para conduzir o Thymio.",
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
    clearPedals();
    if (state.phase === "stopping") return;
    const command: ControlCommand = inputCause
      ? { type: "stop", reason: "input-unavailable", inputCause }
      : { type: "stop", reason: "operator" };
    transition({ phase: "stopping", reason: command.reason, awaitingArm: state.phase === "arming" && !state.armId });
    if (!send(command)) transition({ phase: "idle" });
  }

  function loseInput(cause: InputLoss) {
    clearPedals();
    reading.current = null;
    setHasReading(false);
    if (drive.current.phase === "armed" || drive.current.phase === "arming") {
      const messages: Record<InputLoss, string | null> = {
        "reading-expired": null,
        "orientation-changed": "A orientação do ecrã mudou. Usa o telemóvel em paisagem e prime novamente o pedal.",
        "focus-lost": "A página perdeu o foco. Volta à aplicação e prime novamente o pedal.",
        "page-hidden": "A página ficou em segundo plano. Volta à aplicação e prime novamente o pedal.",
      };
      setError(messages[cause]);
      requestStop(cause);
    }
  }

  function freshReading() {
    const sample = reading.current;
    if (!sample || document.hidden || !document.hasFocus() || sample.landscape !== currentLandscape()) return null;
    return performance.now() - sample.at < MAX_READING_AGE_MS ? sample : null;
  }

  function tick() {
    const sample = freshReading();
    const previous = reading.current;
    if (!sample) {
      if (previous || drive.current.phase === "armed" || drive.current.phase === "arming") {
        if (document.hidden) loseInput("page-hidden");
        else if (!document.hasFocus()) loseInput("focus-lost");
        else if (previous && previous.landscape !== currentLandscape()) loseInput("orientation-changed");
        else loseInput("reading-expired");
      }
      return;
    }
    const { steering } = steeringState(sample);
    const state = drive.current;
    if (state.phase === "armed") ramp.current.advance(performance.now());
    else ramp.current.stop();
    publishPedals();
    const throttle = state.phase === "armed" ? ramp.current.direction * ramp.current.magnitude : 0;
    if ((state.phase === "armed" || state.phase === "arming") && state.armId
      && send({ type: "drive", armId: state.armId, seq: state.seq, throttle,
        steering: state.phase === "arming" ? 0 : steering })) {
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
      const previous = reading.current;
      if (previous && previous.landscape !== currentLandscape()) loseInput("orientation-changed");
    };
    window.screen.orientation?.addEventListener("change", onOrientationChange, { signal });
    window.addEventListener("orientationchange", onOrientationChange, { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) loseInput("page-hidden");
    }, { signal });
    window.addEventListener("pagehide", () => loseInput("page-hidden"), { signal });
    window.addEventListener("blur", () => loseInput("focus-lost"), { signal });
    window.addEventListener("deviceorientation", ({ beta, gamma }) => {
      if (document.hidden || !document.hasFocus()) return;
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

  return {
    phase, input, error, hasReading, pedals, wheelAngle,
    canUsePedals: input === "on" && hasReading && (phase === "armed" || phase === "arming"
      || (phase === "idle" && robotPhase.current === "idle" && wheelsStopped())),
    pressPedal, releasePedal,
    activate, stop: () => requestStop(), reset, receiveStatus, rejectArm, rejectStop,
  };
}

export type TiltDrive = ReturnType<typeof useTiltDrive>;
