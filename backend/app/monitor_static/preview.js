const CONNECT_TIMEOUT = 20_000;
const FRAME_TIMEOUT = 2_000;

export function createPreview({ video, send, onChange }) {
  let sequence = 0;
  let active = null;

  function release() {
    const request = active;
    if (!request) return;
    active = null;
    window.clearTimeout(request.connectTimer);
    request.unwatch?.();
    video.srcObject = null;
    video.hidden = true;
    request.peer?.then((peer) => peer?.close());
    send({ type: "preview-close", requestId: request.id });
  }

  function fail(request, status) {
    if (active !== request) return;
    release();
    onChange(status);
  }

  function play(request) {
    onChange("connecting");
    armConnectTimeout(request);
    video.play().catch((error) => {
      if (active !== request) return;
      if (error.name === "NotAllowedError") {
        window.clearTimeout(request.connectTimer);
        onChange("blocked");
      } else {
        fail(request, "failed");
      }
    });
  }

  function armConnectTimeout(request) {
    window.clearTimeout(request.connectTimer);
    request.connectTimer = window.setTimeout(() => fail(request, "failed"), CONNECT_TIMEOUT);
  }

  function showStream(request, stream) {
    if (active !== request || request.unwatch) return;
    let frameCallback;
    let lastFrame = null;
    let previousTime = 0;

    function frame() {
      if (active !== request) return;
      if (lastFrame === null) {
        window.clearTimeout(request.connectTimer);
        onChange("playing");
      }
      lastFrame = performance.now();
    }

    function nextFrame() {
      frame();
      if (active === request) frameCallback = video.requestVideoFrameCallback(nextFrame);
    }

    function timeUpdate() {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime !== previousTime) {
        previousTime = video.currentTime;
        frame();
      }
    }

    video.srcObject = stream;
    video.hidden = false;
    if (typeof video.requestVideoFrameCallback === "function") {
      frameCallback = video.requestVideoFrameCallback(nextFrame);
    } else {
      video.addEventListener("timeupdate", timeUpdate);
    }
    const watchdog = window.setInterval(() => {
      if (lastFrame === null) return;
      if (document.hidden) lastFrame = performance.now();
      else if (performance.now() - lastFrame >= FRAME_TIMEOUT) fail(request, "failed");
    }, 250);
    request.unwatch = () => {
      window.clearInterval(watchdog);
      if (frameCallback !== undefined) video.cancelVideoFrameCallback(frameCallback);
      video.removeEventListener("timeupdate", timeUpdate);
    };
    play(request);
  }

  return {
    open(sessionId) {
      release();
      const request = active = { id: String(++sequence), peer: null, previewId: null };
      onChange("connecting");
      armConnectTimeout(request);
      if (!send({ type: "preview-open", requestId: request.id, sessionId })) {
        fail(request, "disconnected");
      }
    },
    play() {
      if (active?.unwatch) play(active);
    },
    close() {
      release();
      onChange("closed");
    },
    receive(message) {
      const request = active;
      if (!request) return;
      if (message.type === "preview-status") {
        if (message.requestId !== request.id) return;
        if (message.status !== "ready") {
          fail(request, message.status);
          return;
        }
        if (request.peer) return;
        const { previewId } = message;
        request.previewId = previewId;
        request.peer = import("./preview-peer.js").then((module) => {
          if (active !== request) return null;
          const peer = module.createVideoPeer({
            pairId: previewId, localStream: null,
            send: (signal) => {
              if (active === request) send(module.toPreviewSignal(signal));
            },
            onStream: (stream) => showStream(request, stream),
            onFailure: () => fail(request, "failed"),
          });
          return { close: peer.close, receive: (data) => {
            const signal = module.fromPreviewSignal(data);
            if (signal) peer.receive(signal);
          } };
        }).catch(() => {
          fail(request, "failed");
          return null;
        });
      } else if (request.previewId === message.previewId) {
        request.peer?.then((peer) => peer?.receive(message));
      }
    },
  };
}
