import type { HighBeam } from "../services/protocol";

export function HighBeamButton({ highBeam, enabled, onChange }: {
  highBeam: HighBeam; enabled: boolean; onChange: (active: boolean) => boolean;
}) {
  const on = highBeam.state === "on";
  // O realce só aparece com o flash confirmado pela Camera; o pedido pendente fica tracejado.
  return <button type="button" className="horn-button high-beam-button" aria-label="Máximos"
    title={highBeam.requested ? "Desligar máximos" : "Ligar máximos"} aria-pressed={highBeam.requested}
    aria-busy={highBeam.requested && !on} data-playing={on} disabled={!enabled}
    onClick={() => onChange(!highBeam.requested)}>
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M11 5C6.5 5 4 8 4 12s2.5 7 7 7c1.5 0 2-1.2 2-7s-.5-7-2-7zM16 7h5M16 10h5M16 14h5M16 17h5" />
    </svg>
    <span className="sr-only">Máximos</span>
  </button>;
}
