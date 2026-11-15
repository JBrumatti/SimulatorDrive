from asyncio import Queue, TimerHandle, get_running_loop
from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import uuid4

from ..api.protocol import session_status
from ..robot.controller import PhysicalController
from ..robot.motors import wheel_targets
from ..robot.simulated import SimulatedRobot
from ..video.preview import PreviewRelay

WATCHDOG_SECONDS = 0.3


@dataclass
class Session:
    participants: dict[str, Queue[dict[str, object]]] = field(default_factory=dict)
    pair_id: str | None = None
    camera_streaming: bool = False
    capture_id: str | None = None
    driver_video: str | None = None
    driver_motion: dict[str, object] | None = None
    last_drive_at: int | None = None

    robot: SimulatedRobot = field(default_factory=SimulatedRobot)
    physical: PhysicalController | None = None
    stop_reason: str | None = None
    arm_id: str | None = None
    monitor_changed: Callable[[], None] = field(default=lambda: None, repr=False)
    _latest_seq: int = -1
    _deadline: float = 0
    _watchdog: TimerHandle | None = None

    def set_camera_streaming(self, streaming: bool) -> None:
        if self.camera_streaming == streaming:
            return
        self.camera_streaming = streaming
        self.capture_id = uuid4().hex if streaming else None
        self.driver_video = None
        if not streaming and self.pair_id is not None:
            self.pair_id = uuid4().hex
        self.publish_status()

    def relay_signal(self, role: str, message: dict[str, object]) -> None:
        if not self.camera_streaming or self.pair_id != message["pairId"]:
            return
        recipient = self.participants.get("driver" if role == "camera" else "camera")
        if recipient is not None:
            recipient.put_nowait(message)

    def arm(self) -> bool:
        if self.physical is not None:
            return self.physical.arm(self)
        self.expire_if_due()
        if self.arm_id is not None:
            return False
        loop = get_running_loop()
        self.arm_id = uuid4().hex
        self._latest_seq = -1
        self._deadline = loop.time() + WATCHDOG_SECONDS
        self._watchdog = loop.call_at(self._deadline, self._check_watchdog)
        self.publish_status()
        return True

    def drive(self, arm_id: str, seq: int, throttle: float, steering: float) -> bool:
        if self.physical is not None:
            return self.physical.drive(self, arm_id, seq, steering)
        self.expire_if_due()
        if self.arm_id != arm_id or seq <= self._latest_seq:
            return False
        if self._latest_seq == -1 and seq != 0:
            return False
        self._latest_seq = seq
        self._deadline = get_running_loop().time() + WATCHDOG_SECONDS
        if self.robot.set_targets(*wheel_targets(throttle, steering)):
            self.publish_status()
        return True

    def stop(self, reason: str) -> bool:
        if self.physical is not None:
            return self.physical.stop(self, reason)
        if self._watchdog is not None:
            self._watchdog.cancel()
            self._watchdog = None
        self.arm_id = None
        self.robot.set_targets(0, 0)
        self.stop_reason = reason
        self.publish_status()
        return True

    def expire_if_due(self) -> None:
        if self.arm_id is not None and get_running_loop().time() >= self._deadline:
            self.stop("watchdog-timeout")

    def _check_watchdog(self) -> None:
        self.expire_if_due()
        if self.arm_id is not None:
            self._watchdog = get_running_loop().call_at(self._deadline, self._check_watchdog)

    def publish_status(self) -> None:
        status = session_status(
            driver_connected="driver" in self.participants,
            camera_connected="camera" in self.participants,
            camera_streaming=self.camera_streaming,
            pair_id=self.pair_id,
            left=self.robot.left,
            right=self.robot.right,
            stop_reason=self.stop_reason,
            physical_status=self.physical.status() if self.physical else None,
        )
        arm_id = self.arm_id
        if self.physical is not None and self.physical.owner is self:
            arm_id = self.physical.arm_id
        for role, participant in self.participants.items():
            if role == "driver" and arm_id is not None:
                participant.put_nowait({**status, "armId": arm_id})
            else:
                participant.put_nowait(status)
        self.monitor_changed()


class SessionManager:
    """Atualizar as sessões sem esperar por operações de rede."""

    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}
        self.physical: PhysicalController | None = None
        self.monitor_changed: Callable[[], None] = lambda: None
        self.preview: PreviewRelay | None = None

    def publish_status(self):
        self.monitor_changed()
        for session in self._sessions.values():
            session.publish_status()

    def monitor_sessions(self) -> list[dict[str, object]]:
        result = []
        for session_id, session in sorted(self._sessions.items()):
            physical = session.physical
            drive_phase = "armed" if session.arm_id is not None else "idle"
            if physical is not None and physical.owner is session:
                drive_phase = physical.phase
            result.append({
                "id": session_id,
                "driverConnected": "driver" in session.participants,
                "cameraConnected": "camera" in session.participants,
                "cameraStreaming": session.camera_streaming,
                "captureId": session.capture_id,
                "video": session.driver_video,
                "motion": session.driver_motion,
                "lastDriveAt": session.last_drive_at,
                "drivePhase": drive_phase,
                "robot": physical.status() if physical else {
                    "mode": "simulated",
                    "left": session.robot.left,
                    "right": session.robot.right,
                    "stopReason": session.stop_reason,
                },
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
        else:
            session.driver_motion = None
            session.last_drive_at = None
        if role == "driver" and (
            session.arm_id is not None or (session.physical and session.physical.owner is session)
        ):
            session.stop("driver-disconnected")
        elif session.participants:
            session.publish_status()

        if not session.participants:
            del self._sessions[session_id]
        self.monitor_changed()
