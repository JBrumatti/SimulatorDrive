import type { TrafficLightAlert } from "../services/protocol";
import { TRAFFIC_LIGHT_COLORS } from "../services/trafficVision";

const LIGHT_LABEL = { red: "Semáforo vermelho", yellow: "Semáforo amarelo", green: "Semáforo verde" };

export function AlertOverlay({ stop, trafficLight, crossingSign, obstacle }: {
  stop: boolean; trafficLight: TrafficLightAlert | null; crossingSign: boolean; obstacle: boolean;
}) {
  const lightColor = trafficLight?.color;
  if (!stop && !lightColor && !crossingSign && !obstacle) return null;
  return (
    <section className="traffic-alerts" aria-label="Avisos de trânsito" aria-live="polite" aria-atomic="true">
      {obstacle && <div className="traffic-alert obstacle-alert" role="alert">
        <span className="traffic-alert-symbol" aria-hidden="true">!</span>
        <span><strong>Obstáculo detetado!!!!</strong><small>Paragem automática</small></span>
      </div>}
      {stop && <div className="traffic-alert stop-alert" role="alert">
        <span className="traffic-alert-sign" aria-hidden="true">STOP</span>
        <span>Sinal STOP detetado</span>
      </div>}
      {lightColor && <div className="traffic-alert light-alert" role="alert">
        <span className="traffic-light-icon" aria-hidden="true">
          {TRAFFIC_LIGHT_COLORS.map((lamp) => <i key={lamp} className="lamp"
            data-dim={lightColor !== lamp} />)}
        </span>
        <span>{LIGHT_LABEL[lightColor]}</span>
      </div>}
      {crossingSign && <div className="traffic-alert crossing-alert" role="alert">Sinal de passadeira detetado</div>}
    </section>
  );
}
