import { useRef, useState, type FormEvent } from "react";
import { ROLE_LABELS, SESSION_ID_PATTERN, type Role } from "../services/protocol";
import thymioImage from "../assets/thymio-wireless.webp";

interface HomeProps {
  onJoin: (sessionId: string, role: Role) => void;
}

const ROLE_DESCRIPTIONS = {
  driver: "Conduzir com o vídeo da câmara",
  camera: "Transmitir a imagem para o Driver",
};

export function Home({ onJoin }: HomeProps) {
  const sessionInput = useRef<HTMLInputElement>(null);
  const [sessionId, setSessionId] = useState("");
  const [role, setRole] = useState<Role>("driver");
  const [invalidSession, setInvalidSession] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!SESSION_ID_PATTERN.test(sessionId)) {
      setInvalidSession(true);
      sessionInput.current?.focus();
      return;
    }
    onJoin(sessionId, role);
  }

  return (
    <section className="home" aria-labelledby="view-title">
      <div className="home-content">
        <h1 id="view-title">Entrar numa sessão</h1>
        <p className="intro">Usa o mesmo identificador nos dois dispositivos.</p>

        <form onSubmit={submit} noValidate>
          <div>
            <label htmlFor="session-id">Identificador da sessão</label>
            <div className="session-input">
              <span aria-hidden="true">#</span>
              <input
                ref={sessionInput}
                id="session-id"
                type="text"
                value={sessionId}
                onChange={(event) => {
                  setSessionId(event.target.value);
                  setInvalidSession(false);
                }}
                placeholder="pista-1"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                required
                aria-invalid={invalidSession}
                aria-describedby={invalidSession ? "session-error session-format" : "session-format"}
              />
            </div>
            {invalidSession && (
              <p className="error" id="session-error" role="alert">Identificador de sessão inválido.</p>
            )}
            <p className="hint" id="session-format">
              Usa 1 a 32 caracteres, só com letras minúsculas, algarismos e hífens.
              Começa por uma letra ou um algarismo.
            </p>
          </div>

          <fieldset>
            <legend>Modo</legend>
            <div className="roles">
              {(["driver", "camera"] as const).map((option) => (
                <label key={option} className="role-option">
                  <input
                    type="radio"
                    name="role"
                    value={option}
                    aria-label={ROLE_LABELS[option]}
                    checked={role === option}
                    onChange={() => setRole(option)}
                  />
                  <span className={`role-icon ${option}`} aria-hidden="true" />
                  <span className="role-description">
                    <strong>{ROLE_LABELS[option]}</strong>
                    <span>{ROLE_DESCRIPTIONS[option]}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <button className="primary" type="submit">Entrar na sessão</button>
        </form>
      </div>
      <figure className="robot-figure">
        <img src={thymioImage} alt="" width="1080" height="810" />
        <figcaption>Thymio Wireless</figcaption>
      </figure>
    </section>
  );
}
