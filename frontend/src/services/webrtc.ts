/// <reference types="vite/client" />
import type { Signal } from "./protocol";

export type VideoFailure = "network" | "signaling" | "unsupported";

export interface ReceivedVideo {
  pairId: string;
  stream: MediaStream;
}

const CONNECTION_TIMEOUT_MS = 15_000;

export const VIDEO_FAILURE_MESSAGES: Record<VideoFailure, string> = {
  network: "Os dispositivos não conseguiram ligar-se por vídeo. Liga ambos à mesma rede Wi-Fi e volta a ativar a câmara.",
  signaling: "A negociação do vídeo falhou. Confirma a ligação ao servidor nos dois dispositivos e volta a ativar a câmara.",
  unsupported: "Não foi possível iniciar o WebRTC neste navegador. Verifica o navegador e a configuração de vídeo.",
};

export function createVideoPeer({
  pairId, localStream, send, onStream, onFailure,
}: {
  pairId: string;
  localStream: MediaStream | null;
  send: (signal: Signal) => void;
  onStream: (stream: MediaStream) => void;
  onFailure: (reason: VideoFailure) => void;
}) {
  const stunUrl = import.meta.env.VITE_SMARTDRIVE_STUN_URL?.trim();
  const peer = new RTCPeerConnection({ iceServers: stunUrl ? [{ urls: stunUrl }] : [] });
  let closed = false;
  let connectionTimeout: number;
  let localDescriptionSent = false;
  const outgoingCandidates: RTCIceCandidateInit[] = [];
  const incomingCandidates: RTCIceCandidateInit[] = [];

  function close() {
    if (closed) return;
    closed = true;
    window.clearTimeout(connectionTimeout);
    peer.onicecandidate = null;
    peer.onconnectionstatechange = null;
    peer.oniceconnectionstatechange = null;
    peer.ontrack = null;
    peer.close();
    outgoingCandidates.length = 0;
    incomingCandidates.length = 0;
  }

  function fail(reason: VideoFailure) {
    if (closed) return;
    close();
    onFailure(reason);
  }

  function sendCandidate(candidate: RTCIceCandidateInit) {
    send({ type: "ice-candidate", pairId, candidate });
  }

  async function sendDescription(description: RTCSessionDescriptionInit) {
    if (closed) return;
    await peer.setLocalDescription(description);
    if (closed) return;
    const local = peer.localDescription;
    if (!local || (local.type !== "offer" && local.type !== "answer")) {
      throw new Error("Descrição WebRTC indisponível");
    }
    send({ type: local.type, pairId, sdp: local.sdp });
    localDescriptionSent = true;
    outgoingCandidates.splice(0).forEach(sendCandidate);
  }

  async function apply(signal: Signal) {
    if (closed) return;
    if (signal.type === "ice-candidate") {
      if (peer.remoteDescription) await peer.addIceCandidate(signal.candidate);
      else incomingCandidates.push(signal.candidate);
      return;
    }

    if (peer.remoteDescription || signal.type !== (localStream ? "answer" : "offer")) return;
    await peer.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
    for (const candidate of incomingCandidates.splice(0)) {
      if (closed) return;
      await peer.addIceCandidate(candidate);
    }
    if (!closed && signal.type === "offer") await sendDescription(await peer.createAnswer());
  }

  peer.onicecandidate = ({ candidate }) => {
    if (closed || !candidate) return;
    const data = candidate.toJSON();
    if (localDescriptionSent) sendCandidate(data);
    else outgoingCandidates.push(data);
  };
  function checkConnection() {
    if (peer.connectionState === "failed" || peer.iceConnectionState === "failed") {
      fail("network");
    } else if (peer.connectionState === "connected") {
      window.clearTimeout(connectionTimeout);
    }
  }
  peer.oniceconnectionstatechange = checkConnection;
  peer.onconnectionstatechange = checkConnection;
  connectionTimeout = window.setTimeout(() => {
    fail(peer.remoteDescription ? "network" : "signaling");
  }, CONNECTION_TIMEOUT_MS);
  peer.ontrack = ({ track, streams }) => {
    if (!closed && track.kind === "video") onStream(streams[0] ?? new MediaStream([track]));
  };

  async function offer(stream: MediaStream) {
    for (const track of stream.getVideoTracks()) peer.addTrack(track, stream);
    await sendDescription(await peer.createOffer());
  }

  function negotiationFailed() {
    fail("signaling");
  }

  let pending = localStream ? offer(localStream).catch(negotiationFailed) : Promise.resolve();
  return {
    pairId,
    close,
    receive(signal: Signal) {
      if (!closed && signal.pairId === pairId) pending = pending.then(() => apply(signal)).catch(negotiationFailed);
    },
  };
}
