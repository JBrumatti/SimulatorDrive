import { useEffect, useRef, useState } from "react";
import type { ReportPlayback } from "../services/protocol";
import { VIDEO_FAILURE_MESSAGES, type ReceivedVideo, type VideoFailure } from "../services/webrtc";

const FRAME_TIMEOUT_MS = 2000;
const PLAYBACK_LABELS = {
  connecting: "A ligar vídeo",
  playing: "Vídeo em direto",
  stalled: "Vídeo indisponível",
  blocked: "Vídeo em pausa",
};

function RemoteVideo({ pairId, stream, reportPlayback }: ReceivedVideo & { reportPlayback: ReportPlayback }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"connecting" | "playing" | "stalled">("connecting");
  const [playBlocked, setPlayBlocked] = useState(false);
  const playback = playBlocked ? "blocked" : status;

  useEffect(() => {
    if (playback !== "connecting") reportPlayback(pairId, playback);
  }, [pairId, playback, reportPlayback]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let active = true;
    let callbackId: number | undefined;
    let watchdog: number | undefined;
    let lastFrame = -Infinity;

    function watchFrame() {
      if (!video || !active) return;
      lastFrame = performance.now();
      setStatus("playing");
      watchdog ??= window.setInterval(() => {
        if (performance.now() - lastFrame >= FRAME_TIMEOUT_MS) setStatus("stalled");
      }, 100);
      callbackId = video.requestVideoFrameCallback(watchFrame);
    }

    video.srcObject = stream;
    if (typeof video.requestVideoFrameCallback === "function") {
      callbackId = video.requestVideoFrameCallback(watchFrame);
    } else {
      let previousTime = video.currentTime;
      watchdog = window.setInterval(() => {
        if (video.currentTime !== previousTime && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          previousTime = video.currentTime;
          lastFrame = performance.now();
          setStatus("playing");
        } else if (lastFrame !== -Infinity && performance.now() - lastFrame >= FRAME_TIMEOUT_MS) {
          setStatus("stalled");
        }
      }, 100);
    }
    video.play().catch(() => { if (active) setPlayBlocked(true); });
    return () => {
      active = false;
      if (callbackId !== undefined) video.cancelVideoFrameCallback(callbackId);
      window.clearInterval(watchdog);
      video.srcObject = null;
    };
  }, [stream]);

  async function play() {
    try {
      await videoRef.current?.play();
      setPlayBlocked(false);
    } catch {
      setPlayBlocked(true);
    }
  }

  return (
    <>
      <video ref={videoRef} autoPlay muted playsInline aria-label="Imagem da câmara remota" />
      {playback === "playing" ? (
        <p className="feed-status" role="status">{PLAYBACK_LABELS[playback]}</p>
      ) : (
        <div className="feed-message">
          <strong role="status">{PLAYBACK_LABELS[playback]}</strong>
          {playBlocked && <button type="button" className="secondary" onClick={play}>Reproduzir vídeo</button>}
        </div>
      )}
    </>
  );
}

export function VideoPanel({ video, cameraConnected, cameraStreaming, videoFailure, reportPlayback }: {
  video: ReceivedVideo | null;
  cameraConnected: boolean;
  cameraStreaming: boolean;
  videoFailure: VideoFailure | null;
  reportPlayback: ReportPlayback;
}) {
  if (video) return <RemoteVideo key={video.pairId} {...video} reportPlayback={reportPlayback} />;

  let title = "Nenhuma câmara ligada";
  let message = "Entra no modo Camera noutro dispositivo com o mesmo identificador de sessão.";
  if (videoFailure) {
    title = "Vídeo indisponível";
    message = VIDEO_FAILURE_MESSAGES[videoFailure];
  } else if (cameraConnected) {
    title = cameraStreaming ? "A ligar vídeo" : "À espera da imagem";
    message = cameraStreaming ? "" : "Ativa a câmara no outro dispositivo.";
  }

  return (
    <div className="feed-message" role={videoFailure ? "alert" : "status"}>
      <strong>{title}</strong>
      {message && <p>{message}</p>}
    </div>
  );
}
