export function EmergencyStop({ onStop }: { onStop: () => void }) {
  return (
    <div className="stop-bar">
      <button type="button" className="stop-button" onClick={onStop}>STOP</button>
    </div>
  );
}
