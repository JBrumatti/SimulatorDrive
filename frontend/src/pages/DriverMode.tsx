import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { FullscreenView } from "../components/FullscreenView";
import { VideoPanel } from "../components/VideoPanel";
import { PedalButton } from "../components/PedalButton";
import { ProximityPanel } from "../components/ProximityPanel";
import { AlertOverlay } from "../components/AlertOverlay";
import { HornButton } from "../components/HornButton";
import { HighBeamButton } from "../components/HighBeamButton";
import type { TiltDrive } from "../hooks/useTiltDrive";
import type { HighBeam, HornSound, ReceivedSensors, ReportPlayback, SessionStatus, TurnSignal } from "../services/protocol";
import type { ReceivedVideo, VideoFailure } from "../services/webrtc";

function showTrafficLightHold(status: SessionStatus): string | undefined {
  if (!status.trafficLightBlocked) return;
  if (status.robot.stopReason === "red-light") {
    if (status.robot.phase === "stopping") return "A confirmar a paragem";
    if (status.robot.phase === "unconfirmed") return "Paragem sem confirmação";
    if (status.robot.phase === "idle") return "Paragem confirmada. A aguardar verde.";
  }
  return "A aguardar verde no semáforo da aproximação.";
}

const HIGH_BEAM_NOTICES = {
  unsupported: "Flash indisponível no telemóvel da Camera.",
  failed: "Não foi possível acender o flash da Camera.",
};

function PedalControls({ tilt, robot, onHorn, hornEnabled, hornError, highBeam, highBeamEnabled, onHighBeam }: {
  tilt: TiltDrive; robot: SessionStatus["robot"]; onHorn: (active: boolean, sound: HornSound) => boolean;
  hornEnabled: boolean; hornError: string | null;
  highBeam?: HighBeam; highBeamEnabled: boolean; onHighBeam: (active: boolean) => boolean;
}) {
  const controlError = tilt.error ?? (robot.phase === "unavailable" ? "Thymio indisponível. Verifica a ligação no computador."
    : robot.phase === "unconfirmed" ? "Paragem sem confirmação."
    : robot.phase === "idle" && robot.stopReason === "arm-unconfirmed" ? "Autorização sem confirmação. Tenta novamente."
    : robot.phase === "armed" && tilt.phase === "idle" ? "Thymio em uso noutra sessão." : null);
  const audioError = hornError ?? (robot.hornError === "sd-missing" ? "Cartão microSD não detetado."
    : robot.hornError === "unconfirmed" ? "Som sem confirmação. Tenta novamente." : null);
  // Servidores sem hornSound só sabem tocar a música.
  const playing = robot.hornSound ?? (robot.hornRequested ? "music" : null);
  const soundProps = (sound: HornSound) => ({
    sound, requested: (robot.hornRequested ?? false) && playing === sound,
    active: (robot.hornActive ?? false) && playing === sound,
    enabled: hornEnabled && (sound === "music" || robot.hornSound !== undefined), onChange: onHorn,
  });
  const beamError = highBeam && (highBeam.state === "unsupported"
    || (highBeam.requested && highBeam.state === "failed")) ? HIGH_BEAM_NOTICES[highBeam.state as "unsupported" | "failed"] : null;
  const notice = controlError ?? audioError ?? beamError;
  const needsActivation = tilt.input !== "on";
  const needsOrientation = !needsActivation && !tilt.hasReading && !notice;

  return (
    <section className="drive-controls" aria-label="Controlos de condução">
      {(notice || needsActivation || needsOrientation) && <div className="drive-notice">
        {notice && <p className="drive-error" role="alert">{notice}</p>}
        {needsOrientation && <p role="status">Roda o telemóvel para a horizontal.</p>}
        {needsActivation && <button className="primary drive-activate" type="button" onClick={tilt.activate}
          disabled={tilt.input === "requesting"}>
          {tilt.input === "requesting" ? "A pedir acesso…" : "Ativar direção"}
        </button>}
      </div>}
      <div className="drive-buttons">
        <PedalButton label="Travão / Ré" pedal="brake" pressed={tilt.pedals.brakeHeld}
          disabled={!tilt.canUsePedals}
          onPress={() => tilt.pressPedal("brake")} onRelease={() => tilt.releasePedal("brake")} />
        <div className="horn-buttons">
          <HornButton {...soundProps("horn")} />
          <HornButton {...soundProps("music")} />
          {highBeam && <HighBeamButton highBeam={highBeam} onChange={onHighBeam}
            enabled={highBeamEnabled && (highBeam.state !== "unsupported" || highBeam.requested)} />}
        </div>
        <PedalButton label="Acelerador" pedal="accelerator" pressed={tilt.pedals.acceleratorHeld}
          disabled={!tilt.canUsePedals}
          onPress={() => tilt.pressPedal("accelerator")} onRelease={() => tilt.releasePedal("accelerator")} />
      </div>
    </section>
  );
}

export function DriverMode({ tilt, sensors, video, videoFailure, reportPlayback, setTurnSignal, signalError, setHorn, hornError, setHighBeam, ...session }:
  SessionViewProps & {
    tilt: TiltDrive;
    sensors: ReceivedSensors | null;
    video: ReceivedVideo | null;
    videoFailure: VideoFailure | null;
    reportPlayback: ReportPlayback;
    setTurnSignal: (side: TurnSignal) => boolean;
    signalError: string | null;
    setHorn: (active: boolean, sound: HornSound) => boolean;
    hornError: string | null;
    setHighBeam: (active: boolean) => boolean;
  }) {
  const status = session.connection.phase === "connected" ? session.connection.status : null;

  return (
    <ConnectionStatus {...session} role="driver" compact>
      {status && (
        <>
          <FullscreenView role="driver" title="Visão da câmara"
            controls={<PedalControls tilt={tilt} robot={status.robot} onHorn={setHorn} hornError={hornError}
              highBeam={status.highBeam} onHighBeam={setHighBeam}
              highBeamEnabled={status.cameraConnected || (status.highBeam?.requested ?? false)}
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
        </>
      )}
    </ConnectionStatus>
  );
}
