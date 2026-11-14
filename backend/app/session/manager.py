from asyncio import Queue
from dataclasses import dataclass, field
from uuid import uuid4

from ..api.protocol import session_status


@dataclass
class Session:
    participants: dict[str, Queue[dict[str, object]]] = field(default_factory=dict)
    pair_id: str | None = None
    camera_streaming: bool = False

    def publish_status(self) -> None:
        status = session_status(
            driver_connected="driver" in self.participants,
            camera_connected="camera" in self.participants,
            camera_streaming=self.camera_streaming,
            pair_id=self.pair_id,
        )
        for participant in self.participants.values():
            participant.put_nowait(status)


class SessionManager:
    """Atualizar as sessões sem esperar por operações de rede."""

    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}

    def join(self, session_id: str, role: str) -> Queue[dict[str, object]] | None:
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
        return participant

    def leave(
        self, session_id: str, role: str, participant: Queue[dict[str, object]]
    ) -> None:
        session = self._sessions.get(session_id)
        if session is None or session.participants.get(role) is not participant:
            return

        del session.participants[role]
        if not session.participants:
            del self._sessions[session_id]
            return

        session.pair_id = None
        if role == "camera":
            session.camera_streaming = False
        session.publish_status()

    def set_camera_streaming(self, session_id: str, streaming: bool) -> None:
        session = self._sessions[session_id]
        if session.camera_streaming == streaming:
            return
        session.camera_streaming = streaming
        if not streaming and session.pair_id is not None:
            session.pair_id = uuid4().hex
        session.publish_status()

    def relay_signal(self, session_id: str, role: str, message: dict[str, object]) -> None:
        session = self._sessions[session_id]
        if not session.camera_streaming or session.pair_id != message["pairId"]:
            return
        recipient = session.participants.get("driver" if role == "camera" else "camera")
        if recipient is not None:
            recipient.put_nowait(message)
