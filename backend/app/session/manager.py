from asyncio import Queue
from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import uuid4

from ..api.protocol import session_status
from ..robot.controller import PhysicalController
from ..video.preview import PreviewRelay


@dataclass
class Session:
    physical: PhysicalController
    participants: dict[str, Queue[dict[str, object]]] = field(default_factory=dict)
    pair_id: str | None = None
    camera_streaming: bool = False
    capture_id: str | None = None
    stop_alert: dict[str, object] | None = None
    driver_video: str | None = None
    driver_motion: dict[str, object] | None = None
    last_drive_at: int | None = None

    monitor_changed: Callable[[], None] = field(default=lambda: None, repr=False)

    def set_camera_streaming(self, streaming: bool) -> None:
        if self.camera_streaming == streaming:
            return
        self.camera_streaming = streaming
        self.capture_id = uuid4().hex if streaming else None
        self.stop_alert = None
        self.driver_video = None
        if not streaming and self.pair_id is not None:
            self.pair_id = uuid4().hex
        self.publish_status()

    def report_stop_detection(self, capture_id: str, active: bool, score: float) -> None:
        if not self.camera_streaming or capture_id != self.capture_id:
            return
        if active == (self.stop_alert is not None):
            return
        self.stop_alert = {"label": "stop", "score": score} if active else None
        self.publish_status()

    def relay_signal(self, role: str, message: dict[str, object]) -> None:
        if not self.camera_streaming or self.pair_id != message["pairId"]:
            return
        recipient = self.participants.get("driver" if role == "camera" else "camera")
        if recipient is not None:
            recipient.put_nowait(message)

    def arm(self) -> bool:
        return self.physical.arm(self)

    def drive(self, arm_id: str, seq: int, throttle: float, steering: float) -> bool:
        return self.physical.drive(self, arm_id, seq, throttle, steering)

    def stop(self, reason: str) -> bool:
        return self.physical.stop(self, reason)

    def publish_status(self) -> None:
        status = session_status(
            driver_connected="driver" in self.participants,
            camera_connected="camera" in self.participants,
            camera_streaming=self.camera_streaming,
            pair_id=self.pair_id,
            robot=self.physical.status(),
            capture_id=self.capture_id,
            stop_alert=self.stop_alert,
        )
        arm_id = self.physical.arm_id if self.physical.owner is self else None
        for role, participant in self.participants.items():
            if role == "driver" and arm_id is not None:
                participant.put_nowait({**status, "armId": arm_id})
            else:
                participant.put_nowait(status)
        self.monitor_changed()


class SessionManager:
    """Atualizar as sessões sem esperar por operações de rede."""

    def __init__(self, physical: PhysicalController) -> None:
        self._sessions: dict[str, Session] = {}
        self.physical = physical
        self.monitor_changed: Callable[[], None] = lambda: None
        self.preview: PreviewRelay | None = None

    def publish_status(self):
        self.monitor_changed()
        for session in self._sessions.values():
            session.publish_status()

    def monitor_sessions(self) -> list[dict[str, object]]:
        result = []
        for session_id, session in sorted(self._sessions.items()):
            result.append({
                "id": session_id,
                "driverConnected": "driver" in session.participants,
                "cameraConnected": "camera" in session.participants,
                "cameraStreaming": session.camera_streaming,
                "captureId": session.capture_id,
                "video": session.driver_video,
                "motion": session.driver_motion,
                "lastDriveAt": session.last_drive_at,
                "drivePhase": self.physical.phase if self.physical.owner is session else "idle",
                "robot": self.physical.status(),
            })
        return result

    def active_camera(self, session_id: str) -> Queue | None:
        session = self._sessions.get(session_id)
        if session is not None and session.camera_streaming:
            return session.participants.get("camera")
        return None

    def join(self, session_id: str, role: str) -> Session | None:
        session = self._sessions.get(session_id)
        if session is None:
            session = Session(physical=self.physical, monitor_changed=self.monitor_changed)
            self._sessions[session_id] = session
        if role in session.participants:
            return None

        participant = Queue[dict[str, object]]()
        session.participants[role] = participant
        if len(session.participants) == 2:
            session.pair_id = uuid4().hex
        session.publish_status()
        return session

    def leave(
        self, session_id: str, role: str, participant: Queue[dict[str, object]]
    ) -> None:
        session = self._sessions.get(session_id)
        if session is None or session.participants.get(role) is not participant:
            return

        del session.participants[role]
        session.pair_id = None
        session.driver_video = None
        if role == "camera":
            session.camera_streaming = False
            session.capture_id = None
            session.stop_alert = None
        else:
            session.driver_motion = None
            session.last_drive_at = None
        if role == "driver" and self.physical.owner is session:
            session.stop("driver-disconnected")
        elif session.participants:
            session.publish_status()

        if not session.participants:
            del self._sessions[session_id]
        self.monitor_changed()
