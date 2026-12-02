import type { ReactNode } from "react";
import { ROLE_LABELS, type Role, type SessionStatus } from "../services/protocol";

export type Connection =
  | { phase: "connecting" }
  | { phase: "connected"; status: SessionStatus }
  | { phase: "disconnected"; message: string };

export interface SessionViewProps {
  sessionId: string;
  connection: Connection;
  onLeave: () => void;
}

const CONNECTION_LABELS = {
  connecting: "A ligar",
  connected: "Ligada",
  disconnected: "Desligada",
};

export function ConnectionStatus({ sessionId, role, connection, onLeave, children, compact = false }: SessionViewProps & {
  role: Role;
  children?: ReactNode;
  compact?: boolean;
}) {
  const otherRole = role === "driver" ? "camera" : "driver";
  const status = connection.phase === "connected" ? connection.status : null;
  const otherConnected = role === "driver" ? status?.cameraConnected : status?.driverConnected;

  return (
    <section className={`session${compact ? " session-compact" : ""}`} aria-labelledby="view-title">
      <header className="session-heading">
        <div>
          <h1 id="view-title">{ROLE_LABELS[role]}</h1>
          <p className="session-id">Sessão <strong>{sessionId}</strong></p>
        </div>
        <button className="secondary" type="button" onClick={onLeave}>Sair da sessão</button>
      </header>
      {!compact && <dl className="session-details">
        <div>
          <dt>Ligação ao servidor</dt>
          <dd>
            <span className={`status ${connection.phase}`} role="status">
              <span className="indicator" aria-hidden="true" />
              {CONNECTION_LABELS[connection.phase]}
            </span>
          </dd>
        </div>
        <div>
          <dt>Dispositivo {ROLE_LABELS[otherRole]}</dt>
          <dd>
            <span className={`status${otherConnected ? " connected" : ""}`} role="status">
              <span className="indicator" aria-hidden="true" />
              {otherConnected === undefined ? "Indisponível" : otherConnected ? "Ligado" : "Desligado"}
            </span>
          </dd>
        </div>
        <div>
          <dt>Robô</dt>
          <dd>{status ? "Thymio" : "—"}</dd>
        </div>
      </dl>}
      {compact && connection.phase === "connecting" && <p className="hint" role="status">A ligar à sessão…</p>}
      {connection.phase === "disconnected" && (
        <p className="error" role="alert">{connection.message}</p>
      )}
      {children}
    </section>
  );
}
