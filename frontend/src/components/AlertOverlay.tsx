export function AlertOverlay({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="traffic-alert" role="alert">
      <span className="traffic-alert-sign" aria-hidden="true">STOP</span>
      <span>Sinal STOP detetado</span>
    </div>
  );
}
