import { useEffect, useState } from "react";
import type { ReceivedSensors, TurnSignal } from "../services/protocol";
import { proximityLevel, SENSOR_LABELS, sensorsAreFresh } from "../services/proximity";
import { toggleTurnSignal } from "../services/turnSignals";

// Index order matches prox.horizontal: five front, then rear left and rear right.
const POSITIONS = [
  [55, 104, -55], [86, 82, -25], [120, 73, 0], [154, 82, 25], [185, 104, 55],
  [85, 210, 205], [155, 210, 155],
];

export function ProximityPanel({ sensors, connected, signal, requestedSignal, signalEnabled, onSignal, signalError }: {
  sensors: ReceivedSensors | null; connected: boolean; signal: TurnSignal;
  requestedSignal: TurnSignal; signalEnabled: boolean; onSignal: (side: TurnSignal) => boolean;
  signalError: string | null;
}) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 200);
    return () => window.clearInterval(timer);
  }, []);
  const fresh = sensorsAreFresh(sensors, Math.max(now, performance.now()), connected);

  return (
    <figure className={`proximity-panel${fresh ? "" : " is-stale"}`}
      aria-label={`Sensores de proximidade do Thymio${fresh ? "" : ": sem dados recentes"}`}
      data-fresh={fresh}>
      <svg viewBox="0 0 240 274" role="img" aria-label="Thymio visto de cima com sete sensores">
        {POSITIONS.map(([x, y, angle], index) => {
          const percent = sensors?.message.percent?.[index];
          const level = fresh && percent !== undefined ? proximityLevel(percent) : null;
          const label = level === null ? `${SENSOR_LABELS[index]}: sem dados recentes`
            : `${SENSOR_LABELS[index]}: ${Math.round(percent!)}%, ${level} de 3 segmentos`;
          return (
            <g key={index} transform={`translate(${x} ${y}) rotate(${angle})`} aria-label={label}
              data-sensor={index} data-level={level === null ? "unknown" : level}>
              <title>{label}</title>
              {[0, 1, 2].map((segment) => {
                const innerY = -5 - segment * 17;
                const outerY = innerY - 14;
                const innerWidth = 5 + segment * 2;
                const outerWidth = innerWidth + 2;
                return <polygon key={segment}
                  points={`${-innerWidth},${innerY} ${innerWidth},${innerY} ${outerWidth},${outerY} ${-outerWidth},${outerY}`}
                  className={`sensor-segment${level !== null && segment < level ? " is-filled" : ""}`}
                  data-filled={level !== null && segment < level} />;
              })}
            </g>
          );
        })}
        <path className="thymio-outline"
          d="M50 211 L50 116 Q50 103 63 96 L86 82 Q94 73 108 74 L127 70 Q145 70 155 80 L178 95 Q190 103 190 119 L190 211 Q121 203 50 211 Z" />
        <path className="thymio-front-mark" d="M111 103 L120 94 L129 103" />
      </svg>
      <div className="turn-signal-controls" role="group" aria-label="Piscas">
        <button type="button" aria-label="Pisca esquerdo" title="Pisca esquerdo"
          aria-pressed={requestedSignal === "left" || requestedSignal === "both"} disabled={!signalEnabled}
          data-blinking={connected && (signal === "left" || signal === "both")}
          onClick={() => onSignal(toggleTurnSignal(requestedSignal, "left"))}>
          <svg className="turn-signal-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M20 12H4m7-7-7 7 7 7" />
          </svg>
        </button>
        <button type="button" aria-label="Pisca direito" title="Pisca direito"
          aria-pressed={requestedSignal === "right" || requestedSignal === "both"} disabled={!signalEnabled}
          data-blinking={connected && (signal === "right" || signal === "both")}
          onClick={() => onSignal(toggleTurnSignal(requestedSignal, "right"))}>
          <svg className="turn-signal-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M20 12H4m7-7-7 7 7 7" transform="translate(24 0) scale(-1 1)" />
          </svg>
        </button>
      </div>
      {requestedSignal !== signal && <p className="signal-pending" role="status">A confirmar pisca…</p>}
      {signalError && <p className="signal-pending error" role="alert">{signalError}</p>}
    </figure>
  );
}
