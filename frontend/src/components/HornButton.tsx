import type { HornSound } from "../services/protocol";

const ICONS: Record<HornSound, string> = {
  horn: "M4 10h4l6-5v14l-6-5H4zM17 9a5 5 0 0 1 0 6M20 6a9 9 0 0 1 0 12",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
};

export function HornButton({ sound, requested, active, enabled, onChange }: {
  sound: HornSound; requested: boolean; active: boolean; enabled: boolean;
  onChange: (active: boolean, sound: HornSound) => boolean;
}) {
  const label = sound === "horn" ? "Buzina" : "Música";
  const title = sound === "horn" ? "Tocar buzina" : requested ? "Parar música" : "Tocar música";
  // A buzina toca sempre do início; a música alterna entre tocar e parar.
  return <button type="button" className="horn-button" aria-label={label} title={title}
    aria-pressed={requested} aria-busy={requested && !active} data-playing={active} data-sound={sound}
    disabled={!enabled} onClick={() => onChange(sound === "horn" || !requested, sound)}>
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[sound]} />
    </svg>
    <span className="sr-only">{label}</span>
  </button>;
}
