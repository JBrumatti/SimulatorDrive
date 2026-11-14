import type { Role } from "./protocol";

export function connectSession(sessionId: string, role: Role): WebSocket {
  const url = new URL(`/api/ws/${encodeURIComponent(sessionId)}/${role}`, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(url);
}
