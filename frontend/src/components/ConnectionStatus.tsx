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

export function ConnectionStatus({ sessionId, role, connection, onLeave, children }: SessionViewProps & {
  role: Role;
  children?: ReactNode;
}) {
  const otherRole = role === "driver" ? "camera" : "driver";
  const status = connection.phase === "connected" ? connection.status : null;
  const otherConnected = role === "driver" ? status?.cameraConnected : status?.driverConnected;

  return (
    <section className="panel" aria-labelledby="view-title">
      <div className="view-heading">
        <span className={`role-icon ${role}`} aria-hidden="true" />
        <h1 id="view-title">{ROLE_LABELS[role]}</h1>
      </div>
      <dl className="session-details">
        <div>
          <dt>Sessão</dt>
          <dd className="session-id">{sessionId}</dd>
        </div>
        <div>
          <dt>Ligação ao servidor</dt>
          <dd>
            <span className={`status ${connection.phase}`} role="status">
              <span className="indicator" aria-hidden="true" />
              {CONNECTION_LABELS[connection.phase]}
            </span>
          </dd>
        </div>
        <div className="peer-row">
          <dt>Dispositivo {ROLE_LABELS[otherRole]}</dt>
          <dd>
            <span className={`status${otherConnected ? " connected" : ""}`} role="status">
              <span className="indicator" aria-hidden="true" />
              {otherConnected === undefined ? "Indisponível" : otherConnected ? "Ligado" : "Desligado"}
            </span>
          </dd>
        </div>
        <div>
          <dt>Modo do robô</dt>
          <dd>{status?.robot.mode === "thymio" ? "Thymio Wireless" : status ? "Simulado" : "—"}</dd>
        </div>
      </dl>
      {connection.phase === "disconnected" && (
        <p className="error" role="alert">{connection.message}</p>
      )}
      {children}
      <button className="secondary" type="button" onClick={onLeave}>Sair</button>
    </section>
  );
}
