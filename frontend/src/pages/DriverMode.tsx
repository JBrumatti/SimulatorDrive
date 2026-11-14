import { useState } from "react";
import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { MotionStatus, type MotionStatusProps } from "../components/MotionStatus";
import { VideoPanel } from "../components/VideoPanel";
import type { TiltDrive } from "../hooks/useTiltDrive";
import type { SessionStatus } from "../services/protocol";
import type { VideoFailure } from "../services/webrtc";

const STOP_REASONS = new Map([
  ["operator", "STOP acionado pelo Driver"],
  ["input-unavailable", "Inclinação indisponível"],
  ["watchdog-timeout", "Prazo de comando expirado"],
  ["driver-disconnected", "Driver desligado"],
  ["thymio-link-lost", "Ligação ao Thymio perdida"],
  ["sequence-limit", "Limite da sequência atingido"],
  ["server-shutdown", "Servidor encerrado"],
]);

function TiltControls({ tilt, robot }: { tilt: TiltDrive; robot: SessionStatus["robot"] }) {
  const [operatorToken, setOperatorToken] = useState("");
  const physical = robot.mode === "thymio" ? robot : null;
  const stateLabel = {
    idle: robot.stopReason ? "Paragem confirmada" : "Desarmado",
    arming: "A aguardar autorização",
    armed: "Marcha armada",
    stopping: "A aguardar confirmação da paragem",
  }[tilt.phase];
  const physicalLabel = physical && {
    unavailable: "Robô indisponível",
    unconfirmed: "Paragem sem confirmação",
    idle: stateLabel,
    arming: "A armar",
    armed: tilt.phase === "armed" ? "Marcha armada" : "Robô em uso",
    stopping: "A parar",
  }[physical.phase];
  const canArm = !physical || (physical.phase === "idle" && operatorToken.length >= 16);

  let instructions = "Ativa a inclinação com o celular na horizontal.";
  if (tilt.input === "on") {
    if (!tilt.hasReading) {
      instructions = "Sem leitura válida de inclinação. Coloca o celular na horizontal com a rotação do ecrã desbloqueada.";
    } else if (!tilt.calibrated) {
      instructions = "Segura o celular na posição neutra e calibra.";
    } else if (tilt.phase === "idle" && !tilt.centered) {
      instructions = "Volta à posição neutra para armar.";
    } else if (tilt.phase === "armed") {
      instructions = "Inclina o celular para conduzir.";
    } else {
      instructions = "Neutro calibrado.";
    }
  }

  return (
    <section className="motion-panel" aria-labelledby="tilt-title">
      <h2 id="tilt-title">Controlo por inclinação</h2>
      <p role="status"><strong>{physicalLabel || stateLabel}</strong></p>
      <dl className="wheel-targets">
        <div><dt>Roda esquerda</dt><dd>{robot.left?.toFixed(physical ? 0 : 2) ?? "—"}</dd></div>
        <div><dt>Roda direita</dt><dd>{robot.right?.toFixed(physical ? 0 : 2) ?? "—"}</dd></div>
      </dl>
      {robot.stopReason && <p>Última paragem · {STOP_REASONS.get(robot.stopReason) ?? robot.stopReason}</p>}
      {physical?.detail && <p role="status">{physical.detail}</p>}
      {physical && (
        <label>
          Código do operador
          <input type="password" value={operatorToken} onChange={(event) => setOperatorToken(event.target.value)}
            autoComplete="off" spellCheck={false} />
        </label>
      )}
      <p role={tilt.error ? "alert" : undefined}>{tilt.error ?? instructions}</p>
      {tilt.input !== "on" ? (
        <button className="primary" type="button" onClick={tilt.activate} disabled={tilt.input === "requesting"}>
          {tilt.input === "requesting" ? "A pedir acesso…" : "Ativar inclinação"}
        </button>
      ) : (
        <div className="tilt-actions">
          <button className="secondary" type="button" onClick={tilt.calibrate}
            disabled={!tilt.hasReading || tilt.phase !== "idle"}>Calibrar neutro</button>
          <button className="primary" type="button" onClick={() => { tilt.arm(physical ? operatorToken : undefined); }}
            disabled={!canArm || !tilt.hasReading || !tilt.calibrated || !tilt.centered || tilt.phase !== "idle"}>
            Armar marcha
          </button>
        </div>
      )}
    </section>
  );
}

export function DriverMode({ acknowledgment, sendSample, tilt, stream, videoFailure, ...session }:
  SessionViewProps & MotionStatusProps & { tilt: TiltDrive; stream: MediaStream | null; videoFailure: VideoFailure | null }) {
  return (
    <ConnectionStatus {...session} role="driver">
      {session.connection.phase === "connected" && (
        <>
          <VideoPanel stream={stream} cameraStreaming={session.connection.status.cameraStreaming}
            videoFailure={videoFailure} />
          <TiltControls tilt={tilt} robot={session.connection.status.robot} />
          <details className="gyro-diagnostic">
            <summary>Diagnóstico do giroscópio</summary>
            <MotionStatus acknowledgment={acknowledgment} sendSample={sendSample} />
          </details>
        </>
      )}
    </ConnectionStatus>
  );
}
