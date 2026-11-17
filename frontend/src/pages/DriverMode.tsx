import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import type { PointerEvent } from "react";
import { FullscreenView } from "../components/FullscreenView";
import { MotionStatus, type MotionStatusProps } from "../components/MotionStatus";
import { VideoPanel } from "../components/VideoPanel";
import type { TiltDrive } from "../hooks/useTiltDrive";
import type { ReportPlayback, SessionStatus } from "../services/protocol";
import type { ReceivedVideo, VideoFailure } from "../services/webrtc";
import type { PedalDirection } from "../services/pedals";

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
  const stateLabel = {
    idle: robot.stopReason ? "Paragem confirmada" : "Desarmado",
    arming: "A aguardar autorização",
    armed: "Marcha armada",
    stopping: "A aguardar confirmação da paragem",
  }[tilt.phase];
  const robotLabel = {
    unavailable: "Robô indisponível",
    unconfirmed: "Paragem sem confirmação",
    idle: stateLabel,
    arming: "A armar",
    armed: tilt.phase === "armed" ? "Marcha armada" : "Robô em uso",
    stopping: "A parar",
  }[robot.phase];
  const canArm = robot.phase === "idle";

  let instructions = "Roda o telemóvel para paisagem para conduzir.";
  if (tilt.input === "on") {
    if (!tilt.hasReading) {
      instructions = "Sem leituras de inclinação. Desbloqueia a rotação e roda o telemóvel para paisagem.";
    } else if (tilt.phase === "idle" && !tilt.centered) {
      instructions = "Para armar, mantém o telemóvel nivelado e os pedais livres.";
    } else if (tilt.phase === "arming") {
      instructions = "Mantém o telemóvel no neutro até a marcha ficar armada.";
    } else if (tilt.phase === "armed") {
      instructions = "Mantém um pedal premido para acelerar e baixa um lado do telemóvel para virar.";
    } else {
      instructions = "Mantém o telemóvel de pé em paisagem, com o ecrã virado para ti.";
    }
  }

  function pressPedal(event: PointerEvent<HTMLButtonElement>, direction: PedalDirection) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    tilt.pressPedal(event.pointerId, direction);
  }

  function releasePedal(event: PointerEvent<HTMLButtonElement>) {
    tilt.releasePedal(event.pointerId);
  }

  return (
    <section className="tilt-panel" aria-label="Controlos de condução">
      <div className="tilt-setup">
        <div>
          <p className="tilt-state" role="status">{robotLabel}</p>
          <p className={tilt.error ? "error" : "hint"} role={tilt.error ? "alert" : undefined}>
            {tilt.error ?? instructions}
          </p>
        </div>
        {tilt.input !== "on" ? (
          <button className="primary" type="button" onClick={tilt.activate} disabled={tilt.input === "requesting"}>
            {tilt.input === "requesting" ? "A pedir acesso…" : "Ativar inclinação"}
          </button>
        ) : (
          <div className="tilt-actions">
            <button className="primary" type="button" onClick={tilt.arm}
              disabled={!canArm || !tilt.hasReading || !tilt.centered || tilt.phase !== "idle"}>
              Armar marcha
            </button>
          </div>
        )}
      </div>
      <div className="pedals" aria-label="Pedais de velocidade">
        <button type="button" className="pedal" aria-disabled={tilt.phase !== "armed"}
          onPointerDown={(event) => pressPedal(event, -1)}
          onPointerUp={releasePedal} onPointerCancel={releasePedal} onLostPointerCapture={releasePedal}>
          Recuar
        </button>
        <button type="button" className="pedal" aria-disabled={tilt.phase !== "armed"}
          onPointerDown={(event) => pressPedal(event, 1)}
          onPointerUp={releasePedal} onPointerCancel={releasePedal} onLostPointerCapture={releasePedal}>
          Avançar
        </button>
      </div>
      <div className="tilt-details">
        <dl className="wheel-targets">
          <div><dt>Roda esquerda</dt><dd>{robot.left ?? "—"}</dd></div>
          <div><dt>Roda direita</dt><dd>{robot.right ?? "—"}</dd></div>
        </dl>
        {robot.stopReason && <p>Última paragem · {STOP_REASONS.get(robot.stopReason) ?? robot.stopReason}</p>}
        {robot.detail && <p role="status">{robot.detail}</p>}
      </div>
    </section>
  );
}

export function DriverMode({ acknowledgment, sendSample, tilt, video, videoFailure, reportPlayback, ...session }:
  SessionViewProps & MotionStatusProps & {
    tilt: TiltDrive;
    video: ReceivedVideo | null;
    videoFailure: VideoFailure | null;
    reportPlayback: ReportPlayback;
  }) {
  const status = session.connection.phase === "connected" ? session.connection.status : null;

  return (
    <ConnectionStatus {...session} role="driver">
      {status && (
        <>
          <FullscreenView role="driver" title="Visão da câmara" onStop={tilt.stop}
            controls={<TiltControls tilt={tilt} robot={status.robot} />}>
            <VideoPanel video={video} cameraConnected={status.cameraConnected}
              cameraStreaming={status.cameraStreaming} videoFailure={videoFailure} reportPlayback={reportPlayback} />
          </FullscreenView>
          <details className="gyro-diagnostic">
            <summary>Diagnóstico do giroscópio</summary>
            <MotionStatus acknowledgment={acknowledgment} sendSample={sendSample} />
          </details>
        </>
      )}
    </ConnectionStatus>
  );
}
