import logging
from asyncio import Queue, QueueEmpty, TimerHandle, get_running_loop
from collections.abc import Callable
from dataclasses import dataclass, field
from time import monotonic
from uuid import uuid4

from ..api.protocol import session_status
from ..config import DEFAULT_TRAFFIC_LIGHT_MIN_SIZE
from ..robot.controller import PhysicalController
from ..video.preview import PreviewRelay
from ..vision.traffic_light import is_in_approach_window

vision_logger = logging.getLogger("uvicorn.error").getChild("vision")


def enqueue_latest_sensors(participant, message):
    # Coalesce only sensor snapshots. Preserve all status/error/signalling items.
    queued = []
    while True:
        try:
            item = participant.get_nowait()
        except QueueEmpty:
            break
        if item.get("type") != "sensors":
            queued.append(item)
    for item in queued:
        participant.put_nowait(item)
    participant.put_nowait({**message, "_queuedAt": monotonic()})


@dataclass
class Session:
    physical: PhysicalController
    participants: dict[str, Queue[dict[str, object]]] = field(default_factory=dict)
    pair_id: str | None = None
    camera_streaming: bool = False
    capture_id: str | None = None
    stop_alert: dict[str, object] | None = None
    traffic_light_alert: dict[str, object] | None = None
    crossing_alert: dict[str, object] | None = None
    vision_seq: int = -1
    _vision_expiry: TimerHandle | None = field(default=None, repr=False)
    driver_video: str | None = None
    driver_motion: dict[str, object] | None = None
    last_drive_at: int | None = None
    # Máximos: pedido do Driver e estado do flash confirmado pela Camera.
    high_beam_requested: bool = False
    high_beam_state: str = "off"

    monitor_changed: Callable[[], None] = field(default=lambda: None, repr=False)
    session_id: str = ""
    traffic_light_min_size: float = DEFAULT_TRAFFIC_LIGHT_MIN_SIZE
    _vision_log_state: tuple | None = field(default=None, repr=False)
    # Size of the last red seen in the approach while forward motion is blocked.
    _red_light_size: float | None = field(default=None, init=False, repr=False)

    @property
    def traffic_light_blocked(self) -> bool:
        return self._red_light_size is not None

    def _log_traffic_detection(self, reason: str) -> None:
        crossing = self.crossing_alert or {}
        light = self.traffic_light_alert
        state = (self.stop_alert is not None,
                 light is not None, light.get("color") if light else None,
                 bool(crossing.get("sign")), bool(crossing.get("stripes")))
        if state == self._vision_log_state:
            return
        self._vision_log_state = state
        labels = []
        if self.stop_alert:
            labels.append(f"STOP (modelo={self.stop_alert['score']:.0%})")
        if light:
            color = {"red": "vermelho", "yellow": "amarelo", "green": "verde"}.get(light.get("color"), "detetado")
            labels.append(f"semáforo {color} (modelo={light['score']:.0%})")
        if crossing:
            sources = [label for key, label in (("sign", "sinal"), ("stripes", "riscas")) if crossing.get(key)]
            labels.append(f"passadeira ({' + '.join(sources)})")
        vision_logger.info("Camera: sessao=%s captura=%s seq=%d detecoes=%s motivo=%s.",
                           self.session_id or "—", self.capture_id or "—", self.vision_seq,
                           "; ".join(labels) if labels else "nenhuma", reason)

    def set_camera_streaming(self, streaming: bool) -> None:
        if self.camera_streaming == streaming:
            return
        self.clear_traffic_alerts("nova-captura" if streaming else "captura-parada")
        self.camera_streaming = streaming
        self.capture_id = uuid4().hex if streaming else None
        vision_logger.info("Camera: sessao=%s captura=%s estado=%s.", self.session_id or "—",
                           self.capture_id or "—", "captura iniciada" if streaming else "captura parada")
        self.driver_video = None
        if not streaming:
            self.high_beam_state = "off"
        if not streaming and self.pair_id is not None:
            self.pair_id = uuid4().hex
        self.publish_status()

    def report_stop_detection(self, capture_id: str, active: bool, score: float) -> None:
        if not self.camera_streaming or capture_id != self.capture_id or self.vision_seq >= 0:
            return
        if active == (self.stop_alert is not None):
            return
        self.stop_alert = {"label": "stop", "score": score} if active else None
        self._log_traffic_detection("atualizacao-stop")
        self.publish_status()

    def clear_traffic_alerts(self, reason: str = "captura-terminada") -> None:
        if self._vision_expiry is not None:
            self._vision_expiry.cancel()
            self._vision_expiry = None
        self.stop_alert = self.traffic_light_alert = self.crossing_alert = None
        if self._vision_log_state is not None:
            self._log_traffic_detection(reason)
        self._vision_log_state = None
        self.vision_seq = -1

    def _renew_vision(self) -> None:
        if self._vision_expiry is not None:
            self._vision_expiry.cancel()
        self._vision_expiry = get_running_loop().call_later(2, self._expire_vision)

    def _expire_vision(self) -> None:
        self._vision_expiry = None
        self.stop_alert = self.traffic_light_alert = self.crossing_alert = None
        self._log_traffic_detection("sem-atualizacoes-2s")
        # Keep the sequence: delayed messages must not restore an older result.
        self.publish_status()

    def report_traffic_detection(self, capture_id, seq, active, score, light, crossing) -> None:
        if not self.camera_streaming or capture_id != self.capture_id or seq <= self.vision_seq:
            return
        self.vision_seq = seq
        self._renew_vision()
        self.stop_alert = {"label": "stop", "score": score} if active else None
        self.traffic_light_alert = {key: light[key] for key in ("score", "color") if key in light} if light else None
        self.crossing_alert = crossing if crossing["sign"] or crossing["stripes"] else None
        self._log_traffic_detection("atualizacao")
        self._observe_traffic_light(capture_id, light)
        self.publish_status()

    def _observe_traffic_light(self, capture_id: str, light: dict | None) -> None:
        if not light or "color" not in light or not is_in_approach_window(light["box"]):
            return
        # One light commands each approach, and printed signs are swapped by hand, so a
        # confirmed green in the approach releases the block without matching the red's
        # position. It must look at least half as large, so a distant light cannot.
        size = light["size"]
        if self._red_light_size is not None:
            if light["color"] == "red":
                self._red_light_size = size
            elif light["color"] == "green" and size >= 0.5 * self._red_light_size:
                vision_logger.info("Avanço desbloqueado por verde: sessao=%s captura=%s seq=%d semaforo=%d "
                                   "tamanho=%.3f vermelho=%.3f.", self.session_id, capture_id, self.vision_seq,
                                   light["trackId"], size, self._red_light_size)
                self._red_light_size = None
        elif light["color"] == "red" and size >= self.traffic_light_min_size:
            self._red_light_size = size
            vision_logger.info("Avanço bloqueado por vermelho: sessao=%s captura=%s seq=%d semaforo=%d tamanho=%.3f.",
                               self.session_id, capture_id, self.vision_seq, light["trackId"], size)
            self.physical.stop_for_red_light(self)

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

    def set_turn_signal(self, side: str) -> bool:
        return self.physical.set_turn_signal(self, side)

    def set_high_beam(self, active: bool) -> None:
        if self.high_beam_requested != active:
            self.high_beam_requested = active
            self.publish_status()

    def report_high_beam(self, state: str) -> None:
        # Sem captura ativa, o flash está apagado, mesmo que chegue um relatório atrasado.
        if not self.camera_streaming:
            state = "off"
        if self.high_beam_state != state:
            self.high_beam_state = state
            self.publish_status()

    def set_horn(self, active: bool, sound: str = "music") -> bool:
        return self.physical.set_horn(self, active, sound)

    def publish_status(self) -> None:
        status = session_status(
            driver_connected="driver" in self.participants,
            camera_connected="camera" in self.participants,
            camera_streaming=self.camera_streaming,
            pair_id=self.pair_id,
            robot=self.physical.status(),
            capture_id=self.capture_id,
            stop_alert=self.stop_alert,
            traffic_light_alert=self.traffic_light_alert,
            traffic_light_blocked=self.traffic_light_blocked,
            crossing_alert=self.crossing_alert,
            high_beam={"requested": self.high_beam_requested, "state": self.high_beam_state},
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

    def __init__(self, physical: PhysicalController, *, traffic_light_min_size=DEFAULT_TRAFFIC_LIGHT_MIN_SIZE) -> None:
        self._sessions: dict[str, Session] = {}
        self.physical = physical
        self.traffic_light_min_size = traffic_light_min_size
        self.monitor_changed: Callable[[], None] = lambda: None
        self.preview: PreviewRelay | None = None

    def publish_status(self):
        self.monitor_changed()
        for session in self._sessions.values():
            session.publish_status()

    def publish_sensors(self, message):
        for session in self._sessions.values():
            driver = session.participants.get("driver")
            if driver is not None:
                enqueue_latest_sensors(driver, message)

    def sensor_snapshot(self):
        snapshot = getattr(self.physical, "sensor_snapshot", None)
        return snapshot() if callable(snapshot) else None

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
            session = Session(physical=self.physical, monitor_changed=self.monitor_changed, session_id=session_id,
                              traffic_light_min_size=self.traffic_light_min_size)
            self._sessions[session_id] = session
        if role in session.participants:
            return None

        participant = Queue[dict[str, object]]()
        session.participants[role] = participant
        if len(session.participants) == 2:
            session.pair_id = uuid4().hex
        session.publish_status()
        if role == "driver":
            sensors = self.sensor_snapshot()
            if sensors is not None:
                enqueue_latest_sensors(participant, sensors)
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
            session.clear_traffic_alerts("camera-desligada")
            vision_logger.info("Camera: sessao=%s captura=%s estado=camera desligada.",
                               session_id, session.capture_id or "—")
            session.camera_streaming = False
            session.capture_id = None
            session.high_beam_state = "off"
        else:
            session.high_beam_requested = False
            session.driver_motion = None
            session.last_drive_at = None
            clear_signal = getattr(self.physical, "clear_turn_signal", None)
            if callable(clear_signal):
                clear_signal(session)
            clear_horn = getattr(self.physical, "clear_horn", None)
            if callable(clear_horn):
                clear_horn(session)
        if role == "driver" and self.physical.owner is session:
            session.stop("driver-disconnected")
        elif session.participants:
            session.publish_status()

        if not session.participants:
            del self._sessions[session_id]
        self.monitor_changed()
