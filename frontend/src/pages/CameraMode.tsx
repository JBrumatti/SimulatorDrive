import { useEffect, useRef, useState } from "react";
import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { AlertOverlay } from "../components/AlertOverlay";
import { FullscreenView } from "../components/FullscreenView";
import { startStopDetection, type StopDetection, type StopDetectorState } from "../services/stopDetection";
import type { ReportStopDetection } from "../services/protocol";
import { VIDEO_FAILURE_MESSAGES, type VideoFailure } from "../services/webrtc";

function CameraCapture({ changeCamera, driverConnected, cameraStreaming, videoFailure, captureId, reportStopDetection }: {
  changeCamera: (stream: MediaStream | null) => boolean;
  driverConnected: boolean;
  cameraStreaming: boolean;
  videoFailure: VideoFailure | null;
  captureId: string | null;
  reportStopDetection: ReportStopDetection;
}) {
  const preview = useRef<HTMLVideoElement>(null);
  const capture = useRef<MediaStream | null>(null);
  const requestGeneration = useRef(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopDetection, setStopDetection] = useState<StopDetection>({ active: false, score: 0 });
  const [detectorState, setDetectorState] = useState<StopDetectorState>("loading");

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
    return startStopDetection(preview.current, {
      onChange: (detection) => {
        setStopDetection(detection);
        reportStopDetection(captureId, detection);
      },
      onState: setDetectorState,
    });
  }, [stream, captureId, reportStopDetection]);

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
        {stream && <p className={detectorState === "unavailable" ? "error" : "hint"}
          role={detectorState === "unavailable" ? "alert" : "status"}>
          {detectorState === "unavailable" ? "Deteção STOP indisponível"
            : detectorState === "loading" ? "A iniciar deteção STOP…" : "Deteção STOP ativa"}
        </p>}
      </div>
    }>
      {stream ? (
        <>
          <video ref={preview} autoPlay muted playsInline aria-label="Imagem da câmara local" />
          <AlertOverlay active={stopDetection.active} />
          <p className="feed-status" role="status">{driverConnected ? "Câmara ativa" : "À espera do Driver"}</p>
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

export function CameraMode({ changeCamera, videoFailure, reportStopDetection, ...session }: SessionViewProps & {
  changeCamera: (stream: MediaStream | null) => boolean;
  videoFailure: VideoFailure | null;
  reportStopDetection: ReportStopDetection;
}) {
  return (
    <ConnectionStatus {...session} role="camera">
      {session.connection.phase === "connected" && (
        <CameraCapture changeCamera={changeCamera} videoFailure={videoFailure}
          captureId={session.connection.status.captureId} reportStopDetection={reportStopDetection}
          driverConnected={session.connection.status.driverConnected}
          cameraStreaming={session.connection.status.cameraStreaming} />
      )}
    </ConnectionStatus>
  );
}
