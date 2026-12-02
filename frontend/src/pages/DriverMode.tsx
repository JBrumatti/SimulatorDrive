import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { FullscreenView } from "../components/FullscreenView";
import { MotionStatus, type MotionStatusProps } from "../components/MotionStatus";
import { VideoPanel } from "../components/VideoPanel";
import { PedalButton } from "../components/PedalButton";
import { ProximityPanel } from "../components/ProximityPanel";
import { AlertOverlay } from "../components/AlertOverlay";
import { HornButton } from "../components/HornButton";
import type { TiltDrive } from "../hooks/useTiltDrive";
import type { ReceivedSensors, ReportPlayback, SessionStatus, TurnSignal } from "../services/protocol";
import type { ReceivedVideo, VideoFailure } from "../services/webrtc";

const STOP_REASONS = new Map([
  ["operator", "STOP acionado pelo Driver"],
  ["input-unavailable", "Controlos indisponíveis"],
  ["watchdog-timeout", "Prazo de comando expirado"],
  ["driver-disconnected", "Driver desligado"],
  ["thymio-link-lost", "Ligação ao Thymio perdida"],
  ["sequence-limit", "Limite da sequência atingido"],
  ["server-shutdown", "Servidor encerrado"],
  ["obstacle-detected", "Obstáculo detetado — paragem automática"],
  ["red-light", "Paragem automática por semáforo vermelho"],
]);

function showTrafficLightHold(status: SessionStatus): string | undefined {
  if (!status.trafficLightBlocked) return;
  if (status.robot.stopReason === "red-light") {
    if (status.robot.phase === "stopping") return "A confirmar a paragem";
    if (status.robot.phase === "unconfirmed") return "Paragem sem confirmação";
    if (status.robot.phase === "idle") return "Paragem confirmada. A aguardar verde.";
  }
  return "A aguardar verde no semáforo da aproximação.";
}

function PedalControls({ tilt, robot, onHorn, hornEnabled, hornError }: {
  tilt: TiltDrive; robot: SessionStatus["robot"]; onHorn: (active: boolean) => boolean;
  hornEnabled: boolean; hornError: string | null;
}) {
  const audioError = hornError ?? (robot.hornError === "sd-missing"
    ? "Cartão microSD não detetado. Insere-o com o Thymio desligado."
    : robot.hornError === "unconfirmed" ? "O Thymio não confirmou a buzina. Tenta novamente." : null);
  const stateLabel = {
    idle: robot.stopReason ? "Parado" : "Pronto",
    arming: "A ligar ao Thymio…",
    armed: "Pedais ativos",
    stopping: "A aguardar confirmação da paragem",
  }[tilt.phase];
  const robotLabel = {
    unavailable: "Robô indisponível",
    unconfirmed: "Paragem sem confirmação",
    idle: stateLabel,
    arming: "A ligar ao Thymio…",
    armed: tilt.phase === "armed" ? "Pedais ativos" : "Robô em uso",
    stopping: "A parar",
  }[robot.phase];

  let instructions = "Roda o telemóvel para paisagem para conduzir.";
  if (tilt.input === "on") {
    if (!tilt.hasReading) {
      instructions = "Sem leituras de inclinação. Desbloqueia a rotação e roda o telemóvel para paisagem.";
    } else if (tilt.phase === "arming") {
      instructions = "Mantém o pedal premido enquanto o Thymio confirma. Podes começar com o volante virado.";
    } else if (tilt.phase === "armed") {
      instructions = "Inclina mais para apertar a curva. Travão / Ré trava; volta a premir já parado para recuar.";
    } else {
      instructions = "Acelerador: avançar. Travão / Ré: recuar a partir de parado. Inclina para os lados para virar.";
    }
  }

  return (
    <section className="tilt-panel" aria-label="Pedais e direção">
      <div className="tilt-setup">
        <div>
          <p className="tilt-state" role="status">{robotLabel}</p>
          <p className={tilt.error ? "error" : "hint"} role={tilt.error ? "alert" : undefined}>
            {tilt.error ?? instructions}
          </p>
        </div>
        {tilt.input !== "on" && (
          <button className="primary" type="button" onClick={tilt.activate} disabled={tilt.input === "requesting"}>
            {tilt.input === "requesting" ? "A pedir acesso…" : "Ativar direção"}
          </button>
        )}
      </div>
      <div className="wheel-position" aria-label="Volante">
        <span aria-hidden="true" className="wheel-mark" style={{ transform: `rotate(${tilt.wheelAngle}deg)` }}>↔</span>
        <output aria-label="Ângulo do volante">{Math.round(tilt.wheelAngle)}°</output>
        <span>Direção progressiva até 70°</span>
      </div>
      <div className="pedal-dashboard">
        <span className="pedal-direction" aria-label="Sentido do movimento">
          {tilt.phase === "arming" ? "A preparar" : tilt.pedals.magnitude === 0 ? "Parado"
            : tilt.pedals.direction === 1 ? "Avançar" : "Recuar"}
        </span>
        <HornButton requested={robot.hornRequested ?? false} active={robot.hornActive ?? false}
          enabled={hornEnabled} onChange={onHorn} />
        <output aria-label="Comando de velocidade" className="pedal-command">
          {Math.round(tilt.pedals.magnitude * 100)}% <span>do comando</span>
        </output>
      </div>
      {audioError ? <p className="horn-feedback error" role="alert">{audioError}</p>
        : robot.hornRequested && <p className="horn-feedback" role="status">
            {robot.hornActive ? "Buzina ativa · toca novamente para parar" : "A confirmar buzina…"}
          </p>}
      <div className="tilt-details">
        <dl className="wheel-targets">
          <div><dt>Roda esquerda</dt><dd>{robot.left ?? "—"}</dd></div>
          <div><dt>Roda direita</dt><dd>{robot.right ?? "—"}</dd></div>
        </dl>
        {robot.stopReason && <p>Última paragem · {STOP_REASONS.get(robot.stopReason) ?? robot.stopReason}</p>}
        {robot.detail && <p role="status">{robot.detail}</p>}
      </div>
      <div className="pedal-row">
        <PedalButton label="Travão / Ré" pedal="brake" pressed={tilt.pedals.brakeHeld}
          disabled={!tilt.canUsePedals}
          onPress={() => tilt.pressPedal("brake")} onRelease={() => tilt.releasePedal("brake")} />
        <PedalButton label="Acelerador" pedal="accelerator" pressed={tilt.pedals.acceleratorHeld}
          disabled={!tilt.canUsePedals}
          onPress={() => tilt.pressPedal("accelerator")} onRelease={() => tilt.releasePedal("accelerator")} />
      </div>
    </section>
  );
}

export function DriverMode({ acknowledgment, sendSample, tilt, sensors, video, videoFailure, reportPlayback, setTurnSignal, signalError, setHorn, hornError, ...session }:
  SessionViewProps & MotionStatusProps & {
    tilt: TiltDrive;
    sensors: ReceivedSensors | null;
    video: ReceivedVideo | null;
    videoFailure: VideoFailure | null;
    reportPlayback: ReportPlayback;
    setTurnSignal: (side: TurnSignal) => boolean;
    signalError: string | null;
    setHorn: (active: boolean) => boolean;
    hornError: string | null;
  }) {
  const status = session.connection.phase === "connected" ? session.connection.status : null;

  return (
    <ConnectionStatus {...session} role="driver">
      {status && (
        <>
          <FullscreenView role="driver" title="Visão da câmara"
            controls={<PedalControls tilt={tilt} robot={status.robot} onHorn={setHorn} hornError={hornError}
              hornEnabled={status.robot.hornActive !== undefined && (status.robot.phase === "idle"
                || (status.armId !== undefined && (status.robot.phase === "armed" || status.robot.phase === "arming")))} />}>
            <VideoPanel video={video} cameraConnected={status.cameraConnected}
              cameraStreaming={status.cameraStreaming} videoFailure={videoFailure} reportPlayback={reportPlayback} />
            <aside className="driver-overlays" aria-label="Avisos e sensores">
              <AlertOverlay
                stop={status.cameraConnected && status.cameraStreaming && status.stopAlert !== null}
                trafficLight={status.cameraConnected && status.cameraStreaming ? status.trafficLightAlert : null}
                trafficLightHold={showTrafficLightHold(status)}
                crossingSign={status.cameraConnected && status.cameraStreaming && status.crossingAlert?.sign === true}
                obstacle={status.robot.stopReason === "obstacle-detected"} />
              <ProximityPanel sensors={sensors} connected={status.robot.phase !== "unavailable" && status.robot.phase !== "unconfirmed"}
              signal={status.robot.turnSignal ?? "off"} requestedSignal={status.robot.turnSignalRequested ?? "off"}
              signalEnabled={status.robot.turnSignal !== undefined && (status.robot.phase === "idle"
                || (status.armId !== undefined && (status.robot.phase === "armed" || status.robot.phase === "arming")))}
                signalError={signalError} onSignal={setTurnSignal} />
            </aside>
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
