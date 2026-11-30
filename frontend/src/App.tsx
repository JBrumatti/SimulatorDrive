import { useCallback, useEffect, useRef, useState } from "react";
import type { Connection } from "./components/ConnectionStatus";
import { useTiltDrive } from "./hooks/useTiltDrive";
import { CameraMode } from "./pages/CameraMode";
import { DriverMode } from "./pages/DriverMode";
import { Home } from "./pages/Home";
import { parseServerMessage, toPreviewSignal, type ControlCommand, type MotionAck, type ReportPlayback, type ReportTrafficDetection, type ReceivedSensors, type Role, type RotationRate } from "./services/protocol";
import { connectSession } from "./services/websocket";
import { createVideoPeer, type ReceivedVideo, type VideoFailure } from "./services/webrtc";

interface Selection {
  sessionId: string;
  role: Role;
}

const ERROR_MESSAGES = new Map([
  ["invalid-session-id", "O identificador da sessão é inválido."],
  ["invalid-role", "O papel escolhido é inválido."],
  ["role-in-use", "O papel escolhido já está ocupado nesta sessão."],
  ["invalid-message", "O servidor rejeitou uma mensagem da sessão."],
]);

export function App() {
  const activeSocket = useRef<WebSocket | null>(null);
  const videoPeer = useRef<ReturnType<typeof createVideoPeer> | null>(null);
  const previewPeer = useRef<ReturnType<typeof createVideoPeer> | null>(null);
  const localStream = useRef<MediaStream | null>(null);
  const [remoteVideo, setRemoteVideo] = useState<ReceivedVideo | null>(null);
  const [videoFailure, setVideoFailure] = useState<VideoFailure | null>(null);
  const [sensors, setSensors] = useState<ReceivedSensors | null>(null);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [hornError, setHornError] = useState<string | null>(null);
  const nextSeq = useRef(0);
  const visionSeq = useRef(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [connection, setConnection] = useState<Connection>({ phase: "connecting" });
  const tilt = useTiltDrive(sendControl);
  const [ack, setAck] = useState<(MotionAck & { at: number }) | null>(null);
  const reportPlayback = useCallback<ReportPlayback>((pairId, state) => {
    const socket = activeSocket.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "video-status", pairId, state }));
    }
  }, []);
  const reportTrafficDetection = useCallback<ReportTrafficDetection>((captureId, detection) => {
    const socket = activeSocket.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "traffic-detection", captureId, seq: visionSeq.current++, ...detection }));
    }
  }, []);

  useEffect(() => () => {
    const socket = activeSocket.current;
    activeSocket.current = null;
    socket?.close(1000);
    videoPeer.current?.close();
    previewPeer.current?.close();
    localStream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function clearVideoPeer() {
    videoPeer.current?.close();
    videoPeer.current = null;
    setRemoteVideo(null);
    setVideoFailure(null);
  }

  function clearPreviewPeer() {
    previewPeer.current?.close();
    previewPeer.current = null;
  }

  function clearSessionVideo() {
    clearVideoPeer();
    clearPreviewPeer();
    localStream.current?.getTracks().forEach((track) => track.stop());
    localStream.current = null;
  }

  function changeCamera(stream: MediaStream | null) {
    const socket = activeSocket.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    localStream.current = stream;
    if (!stream) {
      clearVideoPeer();
      clearPreviewPeer();
    }
    socket.send(JSON.stringify({ type: "camera-status", streaming: stream !== null }));
    return true;
  }

  function join(sessionId: string, role: Role) {
    if (activeSocket.current) return;
    setSelection({ sessionId, role });
    setConnection({ phase: "connecting" });
    setAck(null);
    setSensors(null);
    setSignalError(null);
    setHornError(null);
    nextSeq.current = 0;
    visionSeq.current = 0;

    const socket = connectSession(sessionId, role);
    activeSocket.current = socket;

    socket.onmessage = ({ data }) => {
      if (activeSocket.current !== socket || typeof data !== "string") return;
      const message = parseServerMessage(data);
      if (message?.type === "sensors" && role === "driver") {
        setSensors({message, receivedAt: performance.now()});
      } else if (message?.type === "status") {
        if (role === "driver") tilt.receiveStatus(message);
        setConnection({ phase: "connected", status: message });
        const stream = localStream.current;
        const pairId = message.cameraStreaming
          && (role === "driver" || stream) ? message.pairId : null;
        if ((videoPeer.current?.pairId ?? null) !== pairId) {
          clearVideoPeer();
          if (pairId) {
            try {
              videoPeer.current = createVideoPeer({
                pairId,
                localStream: stream,
                send: (signal) => {
                  if (activeSocket.current === socket && socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify(signal));
                  }
                },
                onStream: (stream) => setRemoteVideo({ pairId, stream }),
                onFailure: (reason) => {
                  if (activeSocket.current !== socket) return;
                  setRemoteVideo(null);
                  setVideoFailure(reason);
                  if (role === "driver") reportPlayback(pairId, "failed");
                },
              });
            } catch {
              setVideoFailure("unsupported");
              if (role === "driver") reportPlayback(pairId, "failed");
            }
          }
        }
      } else if (message?.type === "preview-start" && role === "camera") {
        const { previewId } = message;
        if (previewPeer.current?.pairId === previewId) return;
        clearPreviewPeer();
        const stream = localStream.current;
        const reply = (payload: object) => {
          if (activeSocket.current === socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(payload));
          }
        };
        const fail = () => reply({ type: "preview-failed", previewId });
        if (!stream) {
          fail();
          return;
        }
        try {
          previewPeer.current = createVideoPeer({
            pairId: previewId, localStream: stream,
            send: (signal) => reply(toPreviewSignal(signal)),
            onStream: () => {}, onFailure: fail,
          });
        } catch {
          fail();
        }
      } else if (message?.type === "preview-stop" && role === "camera") {
        if (previewPeer.current?.pairId === message.previewId) clearPreviewPeer();
      } else if (message?.type === "preview-signal" && role === "camera") {
        previewPeer.current?.receive(message.signal);
      } else if (message?.type === "motion-ack" && role === "driver") {
        setAck({ ...message, at: performance.now() });
      } else if (message?.type === "error" && message.recoverable) {
        if (message.command === "horn") setHornError(message.code === "https-required"
          ? "Abre por HTTPS para usar a buzina." : "Buzina indisponível. O robô está ocupado ou a parar.");
        if (message.command === "turn-signal") setSignalError(message.code === "https-required"
          ? "Abre por HTTPS para usar os piscas."
          : "Pisca indisponível. O robô está ocupado ou a parar.");
        if (message.command === "arm") tilt.rejectArm(message.code);
        if (message.command === "stop") tilt.rejectStop();
      } else if (message?.type === "error") {
        clearSessionVideo();
        setSensors(null);
        setConnection({
          phase: "disconnected",
          message: ERROR_MESSAGES.get(message.code) ?? "O servidor recusou a ligação.",
        });
      } else if (message?.type === "offer" || message?.type === "answer" || message?.type === "ice-candidate") {
        videoPeer.current?.receive(message);
      }
    };

    socket.onclose = () => {
      if (activeSocket.current !== socket) return;
      activeSocket.current = null;
      clearSessionVideo();
      setSensors(null);
      tilt.reset();
      setConnection((previous) => {
        if (previous.phase === "disconnected") return previous;
        return { phase: "disconnected", message: "A ligação ao servidor foi interrompida." };
      });
    };
  }

  function sendControl(command: ControlCommand): boolean {
    const socket = activeSocket.current;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    if (command.type === "drive" && socket.bufferedAmount > 0) return false;
    socket.send(JSON.stringify(command));
    return true;
  }

  function sendSample(rotationRate: RotationRate): number | null {
    const socket = activeSocket.current;
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 0) return null;
    const seq = nextSeq.current++;
    socket.send(JSON.stringify({ type: "motion-sample", seq, rotationRate }));
    return seq;
  }

  function leave() {
    const socket = activeSocket.current;
    activeSocket.current = null;
    socket?.close(1000);
    clearSessionVideo();
    setSensors(null);
    tilt.reset();
    setSelection(null);
  }

  const session = selection && { sessionId: selection.sessionId, connection, onLeave: leave };


  return (
    <div className="app">
      <main className="workspace">
        {!session ? <Home onJoin={join} /> : selection?.role === "camera"
          ? <CameraMode {...session} changeCamera={changeCamera} videoFailure={videoFailure}
              reportTrafficDetection={reportTrafficDetection} />
          : <DriverMode {...session} acknowledgment={ack} sendSample={sendSample}
              hornError={hornError} setHorn={(active) => {
                setHornError(null);
                return sendControl({type: "horn", active});
              }}
              signalError={signalError} setTurnSignal={(side) => {
                setSignalError(null);
                return sendControl({type: "turn-signal", side});
              }}
              tilt={tilt} sensors={sensors} video={remoteVideo} videoFailure={videoFailure} reportPlayback={reportPlayback} />}
      </main>
    </div>
  );
}
