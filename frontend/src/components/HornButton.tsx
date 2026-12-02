export function HornButton({ requested, active, enabled, onChange }: {
  requested: boolean; active: boolean; enabled: boolean; onChange: (active: boolean) => boolean;
}) {
  return <button type="button" className="horn-button" aria-label="Buzina"
    title={requested ? "Parar buzina" : "Tocar buzina"} aria-pressed={requested}
    aria-busy={requested && !active} data-playing={active} disabled={!enabled} onClick={() => onChange(!requested)}>
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 10h4l6-5v14l-6-5H4zM17 9a5 5 0 0 1 0 6M20 6a9 9 0 0 1 0 12" />
    </svg>
    <span className="sr-only">Buzina</span>
  </button>;
}
