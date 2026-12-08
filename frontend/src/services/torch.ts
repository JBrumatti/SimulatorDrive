import type { HighBeamState } from "./protocol";

// A lanterna (flash) ainda não faz parte dos tipos do DOM; o Chrome para Android expõe-na
// como capacidade e restrição "torch" da faixa de vídeo da câmara traseira.
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchSettings = MediaTrackSettings & { torch?: boolean };

export function torchSupported(track: MediaStreamTrack): boolean {
  const capabilities = track.getCapabilities?.() as TorchCapabilities | undefined;
  return capabilities?.torch === true;
}

export function torchState(track: MediaStreamTrack): HighBeamState {
  if (!torchSupported(track)) return "unsupported";
  return (track.getSettings() as TorchSettings).torch ? "on" : "off";
}

export async function applyTorch(track: MediaStreamTrack, on: boolean): Promise<HighBeamState> {
  if (!torchSupported(track)) return "unsupported";
  try {
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  } catch {
    return "failed";
  }
  const state = torchState(track);
  return on && state !== "on" ? "failed" : state;
}
