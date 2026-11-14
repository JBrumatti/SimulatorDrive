import type { Signal } from "./protocol";

export function createVideoPeer({
  pairId, localStream, send, onStream, onFailure,
}: {
  pairId: string;
  localStream: MediaStream | null;
  send: (signal: Signal) => void;
  onStream: (stream: MediaStream) => void;
  onFailure: () => void;
}) {
  const peer = new RTCPeerConnection();
  let closed = false;
  let localDescriptionSent = false;
  const outgoingCandidates: RTCIceCandidateInit[] = [];
  const incomingCandidates: RTCIceCandidateInit[] = [];

  function close() {
    if (closed) return;
    closed = true;
    peer.onicecandidate = null;
    peer.onconnectionstatechange = null;
    peer.ontrack = null;
    peer.close();
    outgoingCandidates.length = 0;
    incomingCandidates.length = 0;
  }

  function fail() {
    if (closed) return;
    close();
    onFailure();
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
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "failed") fail();
  };
  peer.ontrack = ({ track, streams }) => {
    if (!closed && track.kind === "video") onStream(streams[0] ?? new MediaStream([track]));
  };

  async function offer(stream: MediaStream) {
    for (const track of stream.getVideoTracks()) peer.addTrack(track, stream);
    await sendDescription(await peer.createOffer());
  }

  let pending = localStream ? offer(localStream).catch(fail) : Promise.resolve();
  return {
    pairId,
    close,
    receive(signal: Signal) {
      if (!closed && signal.pairId === pairId) pending = pending.then(() => apply(signal)).catch(fail);
    },
  };
}
