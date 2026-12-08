import { useEffect, useRef, useState } from "react";
import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { FullscreenView } from "../components/FullscreenView";
import { startTrafficDetection, type TrafficDetectorState } from "../services/trafficDetection";
import type { HighBeamState, ReportTrafficDetection } from "../services/protocol";
import { applyTorch, torchState } from "../services/torch";

// Alguns Android apagam o flash quando a câmara se reconfigura; confirma periodicamente.
const TORCH_CHECK_MS = 2000;
import { VIDEO_FAILURE_MESSAGES, type VideoFailure } from "../services/webrtc";

function CameraCapture({ changeCamera, driverConnected, cameraStreaming, videoFailure, captureId, reportTrafficDetection,
  highBeamRequested, reportHighBeam }: {
  changeCamera: (stream: MediaStream | null) => boolean;
  driverConnected: boolean;
  cameraStreaming: boolean;
  videoFailure: VideoFailure | null;
  captureId: string | null;
  reportTrafficDetection: ReportTrafficDetection;
  highBeamRequested: boolean;
  reportHighBeam: (state: HighBeamState) => void;
}) {
  const preview = useRef<HTMLVideoElement>(null);
  const capture = useRef<MediaStream | null>(null);
  const requestGeneration = useRef(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detectorState, setDetectorState] = useState<TrafficDetectorState>("loading");
  const [crossingState, setCrossingState] = useState<TrafficDetectorState>("loading");
  const [lightState, setLightState] = useState<TrafficDetectorState>("loading");

  useEffect(() => () => {
    requestGeneration.current += 1;
    capture.current?.getTracks().forEach((track) => track.stop());
    capture.current = null;
  }, []);

  useEffect(() => {
    const video = preview.current;
    if (!video) return;
    video.srcObject = stream;
    return () => { video.srcObject = null; };
  }, [stream]);

  useEffect(() => {
    if (!stream || !preview.current || !captureId) return;
    return startTrafficDetection(preview.current, {
      onChange: (detection) => reportTrafficDetection(captureId, detection),
      onState: setDetectorState,
      onCrossingState: setCrossingState,
      onLightState: setLightState,
    });
  }, [stream, captureId, reportTrafficDetection]);

  useEffect(() => {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    let active = true;
    let busy = false;
    async function sync() {
      if (busy || !track) return;
      busy = true;
      const current = torchState(track);
      const wanted = highBeamRequested ? "on" : "off";
      const state = current === wanted || current === "unsupported" ? current : await applyTorch(track, highBeamRequested);
      busy = false;
      if (active) reportHighBeam(state);
    }
    void sync();
    const timer = window.setInterval(sync, TORCH_CHECK_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [stream, highBeamRequested, reportHighBeam]);

  function stopCamera() {
    const current = capture.current;
    if (!current) return;
    capture.current = null;
    current.getTracks().forEach((track) => track.stop());
    changeCamera(null);
    setStream(null);
  }

  async function startCamera() {
    setError(null);
    if (!window.isSecureContext) {
      setError("Abre a aplicação por HTTPS para aceder à câmara.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("A câmara está indisponível neste navegador.");
      return;
    }
    const generation = ++requestGeneration.current;
    setRequesting(true);
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
      if (generation !== requestGeneration.current || !changeCamera(next)) {
        next.getTracks().forEach((track) => track.stop());
        return;
      }
      capture.current = next;
      setStream(next);
      for (const track of next.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (capture.current !== next) return;
          stopCamera();
          setError("A captura terminou. Ativa a câmara para tentar novamente.");
        }, { once: true });
      }
    } catch (failure) {
      if (generation !== requestGeneration.current) return;
      setError(failure instanceof DOMException && failure.name === "NotAllowedError"
        ? "O acesso à câmara foi recusado. Verifica as permissões do navegador."
        : "A câmara está indisponível. Tenta novamente.");
    } finally {
      if (generation === requestGeneration.current) setRequesting(false);
    }
  }

  return (
    <FullscreenView role="camera" title="Pré-visualização da câmara" controls={
      <div className="camera-controls">
        <button className={stream ? "secondary" : "primary"} type="button"
          disabled={requesting || !!stream !== cameraStreaming} onClick={stream ? stopCamera : startCamera}>
          {stream ? "Desativar câmara" : requesting ? "A pedir acesso à câmara…" : "Ativar câmara"}
        </button>
        {videoFailure && <p className="error" role="alert">{VIDEO_FAILURE_MESSAGES[videoFailure]}</p>}
        {stream && (detectorState !== "ready" || crossingState === "unavailable" || lightState === "unavailable") && <div>
          {detectorState !== "ready" && <p className={detectorState === "unavailable" ? "error" : "hint"}
            role={detectorState === "unavailable" ? "alert" : "status"}>
            {detectorState === "unavailable" ? "Reconhecimento de STOP indisponível" : "A iniciar reconhecimento de STOP…"}
          </p>}
          {crossingState === "unavailable" && <p className="error" role="status">Reconhecimento de passadeira indisponível</p>}
          {lightState === "unavailable" && <p className="hint" role="status">A usar o detetor de semáforo em papel.</p>}
        </div>}
      </div>
    }>
      {stream ? (
        <>
          <video ref={preview} autoPlay muted playsInline aria-label="Imagem da câmara local" />
          <p className={driverConnected ? "sr-only" : "feed-status"} role="status">{driverConnected ? "Câmara ativa" : "À espera do Driver"}</p>
        </>
      ) : (
        <div className="feed-message">
          <strong role="status">Câmara desativada</strong>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </FullscreenView>
  );
}

export function CameraMode({ changeCamera, videoFailure, reportTrafficDetection, reportHighBeam, ...session }: SessionViewProps & {
  changeCamera: (stream: MediaStream | null) => boolean;
  videoFailure: VideoFailure | null;
  reportTrafficDetection: ReportTrafficDetection;
  reportHighBeam: (state: HighBeamState) => void;
}) {
  return (
    <ConnectionStatus {...session} role="camera" compact>
      {session.connection.phase === "connected" && (
        <CameraCapture changeCamera={changeCamera} videoFailure={videoFailure}
          captureId={session.connection.status.captureId} reportTrafficDetection={reportTrafficDetection}
          driverConnected={session.connection.status.driverConnected}
          cameraStreaming={session.connection.status.cameraStreaming}
          highBeamRequested={session.connection.status.highBeam?.requested ?? false} reportHighBeam={reportHighBeam} />
      )}
    </ConnectionStatus>
  );
}
