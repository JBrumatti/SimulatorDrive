import { useEffect, useRef, useState } from "react";
import { VIDEO_FAILURE_MESSAGES, type VideoFailure } from "../services/webrtc";

const FRAME_TIMEOUT_MS = 2000;

function RemoteVideo({ stream }: { stream: MediaStream }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState("A ligar vídeo");
  const [playBlocked, setPlayBlocked] = useState(false);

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
      setStatus("Vídeo em direto");
      watchdog ??= window.setInterval(() => {
        if (performance.now() - lastFrame >= FRAME_TIMEOUT_MS) setStatus("Vídeo indisponível");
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
          setStatus("Vídeo em direto");
        } else if (lastFrame !== -Infinity && performance.now() - lastFrame >= FRAME_TIMEOUT_MS) {
          setStatus("Vídeo indisponível");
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
      <p role="status">{status}</p>
      {playBlocked && <button type="button" className="secondary" onClick={play}>Reproduzir vídeo</button>}
    </>
  );
}

export function VideoPanel({ stream, cameraStreaming, videoFailure }: {
  stream: MediaStream | null;
  cameraStreaming: boolean;
  videoFailure: VideoFailure | null;
}) {
  return (
    <section className="video-panel" aria-label="Vídeo do Driver">
      {stream ? <RemoteVideo key={stream.id} stream={stream} /> : (
        <p role="status">{cameraStreaming && !videoFailure ? "A ligar vídeo" : "Vídeo indisponível"}</p>
      )}
      {videoFailure && <p role="alert">{VIDEO_FAILURE_MESSAGES[videoFailure]}</p>}
    </section>
  );
}
