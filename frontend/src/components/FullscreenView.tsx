import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Role } from "../services/protocol";
import { EmergencyStop } from "./EmergencyStop";

interface FullscreenViewProps {
  role: Role;
  title: string;
  children: ReactNode;
  controls: ReactNode;
  onStop?: () => void;
}

export function FullscreenView({ role, title, children, controls, onStop }: FullscreenViewProps) {
  const view = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const transitioning = useRef(false);
  const [mode, setMode] = useState<"native" | "expanded" | null>(null);

  useEffect(() => {
    const element = view.current;
    function syncFullscreen() {
      const active = document.fullscreenElement === element;
      setMode((current) => active ? "native" : current === "native" ? null : current);
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    if (mode !== "expanded") return;
    function exitWithEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMode(null);
      toggle.current?.focus({ preventScroll: true });
    }
    document.addEventListener("keydown", exitWithEscape);
    return () => document.removeEventListener("keydown", exitWithEscape);
  }, [mode]);

  async function toggleFullscreen() {
    const element = view.current;
    if (!element || transitioning.current) return;
    toggle.current?.focus({ preventScroll: true });

    if (mode === "expanded") {
      setMode(null);
      return;
    }
    if (!document.fullscreenEnabled || !element.requestFullscreen) {
      setMode("expanded");
      return;
    }

    transitioning.current = true;
    try {
      if (document.fullscreenElement === element) {
        await document.exitFullscreen();
        return;
      }
      await element.requestFullscreen({ navigationUI: "hide" });
    } catch {
      if (element.isConnected && mode === null) setMode("expanded");
      return;
    } finally {
      transitioning.current = false;
    }

    if (role === "driver" && document.fullscreenElement === element) {
      const orientation = window.screen.orientation as (ScreenOrientation & {
        lock?: (orientation: "landscape") => Promise<void>;
      }) | undefined;
      await orientation?.lock?.("landscape").catch(() => undefined);
    }
  }

  const fullscreenLabel = mode ? "Sair do ecrã inteiro" : "Ecrã inteiro";

  return (
    <section ref={view} className={`video-view${mode ? " is-fullscreen" : ""}`} aria-label={title}>
      <header className="video-view-header">
        <h2>{title}</h2>
        <button ref={toggle} className="secondary fullscreen-toggle" type="button" onClick={toggleFullscreen}>
          <span className="fullscreen-icon" aria-hidden="true" />
          {fullscreenLabel}
        </button>
      </header>
      <div className="video-screen">{children}</div>
      {role === "driver" && <p className="rotate-hint">Roda o telemóvel para a horizontal.</p>}
      <footer className="video-view-footer">
        <div className="video-controls">{controls}</div>
        {onStop && <EmergencyStop onStop={onStop} />}
      </footer>
    </section>
  );
}
