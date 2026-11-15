"""Sinalização da vista local, separada da ligação Camera ↔ Driver."""

from asyncio import Event, Queue
from collections import deque
from dataclasses import dataclass, field
from typing import TYPE_CHECKING
from uuid import uuid4

from ..api.protocol import SESSION_ID_PATTERN, decode_client_message
from .signaling import parse_signal

if TYPE_CHECKING:
    from ..session.manager import SessionManager

MAX_PENDING_SIGNALS = 64


@dataclass(eq=False)
class PanelConnection:
    wake: Event = field(default_factory=Event)
    messages: deque = field(default_factory=deque)
    overloaded: bool = False

    def send(self, message: dict) -> None:
        if len(self.messages) >= MAX_PENDING_SIGNALS:
            self.overloaded = True
        elif not self.overloaded:
            self.messages.append(message)
        self.wake.set()


@dataclass(frozen=True)
class Preview:
    id: str
    request_id: str
    session_id: str
    panel: PanelConnection
    camera: Queue

    def status(self, status: str) -> None:
        self.panel.send({
            "type": "preview-status", "status": status, "requestId": self.request_id, "previewId": self.id,
        })


def parse_preview_signal(message: dict) -> dict | None:
    kind = message["type"].removeprefix("preview-")
    signal = parse_signal({**message, "type": kind, "pairId": message.get("previewId")})
    if signal is not None:
        signal["previewId"] = signal.pop("pairId")
        signal["type"] = message["type"]
    return signal


class PreviewRelay:
    def __init__(self, manager: "SessionManager"):
        self.manager = manager
        self.by_panel: dict[PanelConnection, Preview] = {}
        self.by_session: dict[str, Preview] = {}

    def receive_panel(self, panel: PanelConnection, text: str | None) -> bool:
        message = decode_client_message(text)
        if message is None:
            return False
        kind = message["type"]
        if kind in ("preview-open", "preview-close"):
            request = message.get("requestId")
            if not isinstance(request, str) or not 0 < len(request) <= 64:
                return False
            if kind == "preview-close":
                current = self.by_panel.get(panel)
                if current is not None and current.request_id == request:
                    self.end(current, "closed")
            else:
                session_id = message.get("sessionId")
                if not isinstance(session_id, str) or SESSION_ID_PATTERN.fullmatch(session_id) is None:
                    return False
                self.open(panel, request, session_id)
            return True
        if kind not in ("preview-answer", "preview-ice-candidate"):
            return False
        signal = parse_preview_signal(message)
        if signal is None:
            return False
        current = self.by_panel.get(panel)
        if current is not None and signal["previewId"] == current.id:
            if current.camera.qsize() >= MAX_PENDING_SIGNALS:
                self.end(current, "failed")
            else:
                current.camera.put_nowait(signal)
        return True

    def open(self, panel: PanelConnection, request: str, session_id: str) -> None:
        current = self.by_panel.get(panel)
        if current is not None:
            if current.request_id == request:
                return
            self.end(current, "closed")
        camera = self.manager.active_camera(session_id)
        if camera is None:
            status = "camera-unavailable"
        elif session_id in self.by_session:
            status = "busy"
        elif camera.qsize() >= MAX_PENDING_SIGNALS:
            status = "failed"
        else:
            preview = Preview(uuid4().hex, request, session_id, panel, camera)
            self.by_panel[panel] = self.by_session[session_id] = preview
            preview.status("ready")
            camera.put_nowait({"type": "preview-start", "previewId": preview.id})
            return
        panel.send({"type": "preview-status", "status": status, "requestId": request})

    def receive_camera(self, session_id: str, camera: Queue, message: dict) -> None:
        current = self.by_session.get(session_id)
        if current is None or current.camera is not camera or current.id != message.get("previewId"):
            return
        if message["type"] == "preview-failed":
            self.end(current, "failed")
            return
        signal = parse_preview_signal(message)
        if signal is None:
            self.end(current, "failed")
        else:
            current.panel.send(signal)

    def camera_stopped(self, session_id: str, camera: Queue) -> None:
        current = self.by_session.get(session_id)
        if current is not None and current.camera is camera:
            self.end(current, "camera-unavailable")

    def disconnect_panel(self, panel: PanelConnection) -> None:
        current = self.by_panel.get(panel)
        if current is not None:
            self.end(current, None)

    def end(self, preview: Preview, status: str | None) -> None:
        del self.by_panel[preview.panel]
        del self.by_session[preview.session_id]
        preview.camera.put_nowait({"type": "preview-stop", "previewId": preview.id})
        if status is not None:
            preview.status(status)
