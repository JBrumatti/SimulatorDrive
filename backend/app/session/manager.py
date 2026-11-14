from asyncio import Queue, TimerHandle, get_running_loop
from dataclasses import dataclass, field
from uuid import uuid4

from ..api.protocol import session_status
from ..robot.motors import wheel_targets
from ..robot.simulated import SimulatedRobot

WATCHDOG_SECONDS = 0.3


@dataclass
class Session:
    participants: dict[str, Queue[dict[str, object]]] = field(default_factory=dict)
    pair_id: str | None = None
    camera_streaming: bool = False

    robot: SimulatedRobot = field(default_factory=SimulatedRobot)
    stop_reason: str | None = None
    arm_id: str | None = None
    _latest_seq: int = -1
    _deadline: float = 0
    _watchdog: TimerHandle | None = None

    def set_camera_streaming(self, streaming: bool) -> None:
        if self.camera_streaming == streaming:
            return
        self.camera_streaming = streaming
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

    def stop(self, reason: str) -> None:
        if self._watchdog is not None:
            self._watchdog.cancel()
            self._watchdog = None
        self.arm_id = None
        self.robot.set_targets(0, 0)
        self.stop_reason = reason
        self.publish_status()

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
        )
        for role, participant in self.participants.items():
            if role == "driver" and self.arm_id is not None:
                participant.put_nowait({**status, "armId": self.arm_id})
            else:
                participant.put_nowait(status)


class SessionManager:
    """Atualizar as sessões sem esperar por operações de rede."""

    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}

    def join(self, session_id: str, role: str) -> Session | None:
        session = self._sessions.get(session_id)
        if session is None:
            session = Session()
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
        if role == "camera":
            session.camera_streaming = False
        if role == "driver" and session.arm_id is not None:
            session.stop("driver-disconnected")
        elif session.participants:
            session.publish_status()

        if not session.participants:
            del self._sessions[session_id]
