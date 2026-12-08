"""Arbitragem e envio de comandos para um único Thymio físico."""

import asyncio
import logging
from collections.abc import Callable
from uuid import uuid4

from ..config import MAX_WHEEL_TARGET
from .proximity import DEFAULT_PROXIMITY_REFERENCE, ProximityTelemetry
from .thymio import ACK_TIMEOUT, STARTUP_PROBE_ATTEMPTS, ThymioLink, connect_tdm
from .turn_signals import SIDES, TurnSignals
from .horn import SOUNDS, HornPlayback

logger = logging.getLogger("uvicorn.error").getChild("thymio")
COMMAND_ATTEMPTS = 6
STOP_ATTEMPTS = 10
STOP_ATTEMPT_TIMEOUT = 0.06


def bench_targets(base: int, throttle: float, steering: float) -> tuple[int, int]:
    # Keep the outer wheel at the pedal target; progressively slow the inner
    # wheel to zero. Same-sign targets preserve the robot's drive contract.
    speed = throttle * min(base, MAX_WHEEL_TARGET)
    turn = max(-1.0, min(1.0, steering))
    return round(speed * (1 + min(turn, 0))), round(speed * (1 - max(turn, 0)))


class PhysicalController:
    WATCHDOG_SECONDS = 0.3
    DRIVE_INTERVAL_SECONDS = 0.10

    def __init__(
        self, node_id: str, base_speed: int, changed: Callable[[], None], connect=None,
        proximity_reference=DEFAULT_PROXIMITY_REFERENCE, sensors_changed=None,
        connection="wireless",
    ):
        self.node_id = node_id
        self.connection = connection
        self.base_speed = base_speed
        self.proximity = ProximityTelemetry(proximity_reference)
        self.sensors_changed = sensors_changed
        self.changed = changed
        self.signals = TurnSignals(changed)
        self.horn = HornPlayback(changed)
        self.connect = connect if connect is not None else connect_tdm
        self.phase = "unavailable"
        self.detail = "A procurar o Thymio no TDM local."
        self.targets: tuple[int, int] | None = None
        self.stop_reason: str | None = None
        self.owner = None
        self.arm_id: str | None = None
        self._latest: tuple[int, int] | None = None
        self._inflight: tuple[int, int] | None = None
        self._latest_seq = -1
        self._deadline = 0.0
        self._epoch = 0
        self._seq = 0
        self._wake = asyncio.Event()
        self._closing = False
        self._stop_attempted = False

    def sensor_snapshot(self):
        return self.proximity.snapshot()

    def _on_sensors(self, raw):
        if not self.proximity.update(raw):
            return
        self._stop_for_obstacle()
        if self.sensors_changed is not None:
            self.sensors_changed(self.proximity.snapshot())

    def _stop_for_obstacle(self) -> bool:
        if self.phase != "armed" or self.owner is None:
            return False
        maximum = min(self.base_speed, MAX_WHEEL_TARGET)
        targets = (self.targets, self._latest, self._inflight)
        if not any(pair is not None and max(abs(value) for value in pair) >= maximum for pair in targets):
            return False
        sample = self.proximity.snapshot()
        if sample["ageMs"] is None or sample["ageMs"] > sample["staleAfterMs"]:
            return False
        if not any(value > 50 for value in sample["percent"]):
            return False
        logger.info("Obstáculo detetado: paragem automática com alvo máximo configurado.")
        return self.stop(self.owner, "obstacle-detected")

    def stop_for_red_light(self, session) -> None:
        if self.owner is not session or self.phase not in ("arming", "armed"):
            return
        targets = (self.targets, self._latest, self._inflight)
        if any(pair is not None and sum(pair) > 0 for pair in targets):
            self.stop(session, "red-light")

    def _clear_sensors(self):
        self.proximity.clear()
        if self.sensors_changed is not None:
            self.sensors_changed(self.proximity.snapshot())

    def status(self) -> dict:
        left, right = self.targets if self.targets is not None else (None, None)
        return {
            "mode": "thymio", "left": left, "right": right, "stopReason": self.stop_reason,
            "phase": self.phase, "detail": self.detail,
            "turnSignal": self.signals.confirmed,
            "turnSignalRequested": self.signals.requested,
            "hornActive": self.horn.active, "hornRequested": self.horn.requested,
            "hornError": self.horn.error, "hornSound": self.horn.sound,
        }

    def arm(self, session) -> bool:
        if self.phase != "idle":
            return False
        if self.signals.owner is not None and self.signals.owner is not session:
            self.signals.clear()
        if self.horn.owner is not None and self.horn.owner is not session:
            self.horn.clear()
        self.owner = session
        self.arm_id = uuid4().hex
        self._latest_seq = -1
        self._deadline = asyncio.get_running_loop().time() + self.WATCHDOG_SECONDS
        self.phase = "arming"
        self.detail = ""
        self.stop_reason = None
        self._wake.set()
        self.changed()
        return True

    def set_turn_signal(self, session, side) -> bool:
        if side not in SIDES or self.phase not in ("idle", "arming", "armed"):
            return False
        if self.owner is not None and self.owner is not session:
            return False
        if self.signals.owner is not None and self.signals.owner is not session:
            return False
        self.signals.request(session, side)
        self._wake.set()
        return True

    def clear_turn_signal(self, session):
        self.signals.clear(session)
        self._wake.set()

    def set_horn(self, session, active, sound="music") -> bool:
        if type(active) is not bool or sound not in SOUNDS or self.phase not in ("idle", "arming", "armed"):
            return False
        if self.owner is not None and self.owner is not session:
            return False
        if self.horn.owner is not None and self.horn.owner is not session:
            return False
        self.horn.request(session, active, sound)
        self._wake.set()
        return True

    def clear_horn(self, session):
        self.horn.clear(session)
        self._wake.set()

    def drive(self, session, arm_id: str, seq: int, throttle: float, steering: float) -> bool:
        if self.phase not in ("arming", "armed") or self.owner is not session or self.arm_id != arm_id:
            return False
        now = asyncio.get_running_loop().time()
        if now >= self._deadline:
            self._expire("driver")
            return False
        if seq <= self._latest_seq or (self._latest_seq == -1 and seq != 0):
            return False
        if self.phase == "arming" and (throttle != 0 or steering != 0):
            return False
        if throttle > 0 and session.traffic_light_blocked:
            self.stop(session, "red-light")
            return False
        self._latest_seq = seq
        self._deadline = now + self.WATCHDOG_SECONDS
        self._latest = bench_targets(self.base_speed, throttle, steering)
        self._stop_for_obstacle()
        self._wake.set()
        return True

    def _expire(self, source: str):
        logger.info("Watchdog: origem=%s fase=%s marcha=%d ultimo_driver_seq=%d proximo_tdm_seq=%d.",
                    source, self.phase, self._epoch, self._latest_seq, self._seq)
        self.stop(self.owner, "watchdog-timeout")

    def stop(self, session, reason: str) -> bool:
        if self.owner is None or self.owner is session:
            self.signals.clear()
            self.horn.clear()
        if self.phase == "idle":
            self._stop_attempted = False
            self.owner = session
            self.stop_reason = reason
            self.phase = "stopping"
            self._wake.set()
            self.changed()
            return True
        if self.owner is not session or self.phase not in ("arming", "armed", "stopping"):
            return False
        if self.phase == "stopping":
            if reason == "operator":
                self.stop_reason = reason
                self.changed()
            return True
        self.arm_id = None
        self._latest = None
        self._stop_attempted = False
        self.stop_reason = reason
        self.phase = "stopping"
        self._wake.set()
        self.changed()
        return True

    def _clear_motion(self):
        self.owner = None
        self.arm_id = None
        self._latest = None
        self._inflight = None

    def close(self):
        self.signals.unavailable()
        self.horn.unavailable()
        self._clear_sensors()
        if self.owner is not None:
            self.stop(self.owner, "server-shutdown")
        self._closing = True
        self._wake.set()

    async def run(self):
        while not self._closing:
            try:
                with self.connect() as client:
                    link = await ThymioLink.open(client, self.node_id, self.connection)
                    link.on_sensors = self._on_sensors
                    link.on_signal = self.signals.acknowledge
                    link.on_horn = self.horn.acknowledge
                    self._epoch = 0
                    if await link.probe(0, STARTUP_PROBE_ATTEMPTS) != (0, 0, 0):
                        raise RuntimeError("O programa local não confirmou alvos a zero.")
                    self.phase = "idle"
                    self.detail = ""
                    self.targets = (0, 0)
                    self.changed()
                    try:
                        await self._serve(link)
                    finally:
                        if self.owner is not None and not self._stop_attempted:
                            self.stop(self.owner, "thymio-link-lost")
                            try:
                                await self._confirm(link, "sd_stop", [self._epoch], (3, self._epoch, 0))
                            except Exception:
                                logger.debug("Paragem de encerramento sem confirmação.", exc_info=True)
            except Exception as error:
                self.signals.unavailable()
                self.horn.unavailable()
                self._clear_sensors()
                was_moving = self.owner is not None or self.phase == "unconfirmed"
                self._clear_motion()
                self.phase = "unconfirmed" if was_moving else "unavailable"
                self.targets = None
                self.detail = str(error) or f"O Thymio deixou de responder dentro do prazo ({type(error).__name__})."
                if was_moving and not self.stop_reason:
                    self.stop_reason = "thymio-link-lost"
                logger.warning("Thymio indisponível: %s", self.detail)
                self.changed()
                if not self._closing:
                    await asyncio.sleep(1)

    async def _confirm(self, link: ThymioLink, name: str, data: list[int], key: tuple[int, int, int]):
        phase = self.phase
        loop = asyncio.get_running_loop()
        if name == "sd_stop":
            self._stop_attempted = True
            max_attempts = STOP_ATTEMPTS
            attempt_timeout = STOP_ATTEMPT_TIMEOUT
            deadline = loop.time() + STOP_ATTEMPT_TIMEOUT * STOP_ATTEMPTS
        else:
            max_attempts = COMMAND_ATTEMPTS
            attempt_timeout = ACK_TIMEOUT / COMMAND_ATTEMPTS
            deadline = loop.time() + ACK_TIMEOUT
        # A retransmissão mantém a mesma sequência. O robô confirma um
        # duplicado sem reaplicar os alvos nem renovar o watchdog.
        last_error = None
        attempts = 0
        for attempt in range(1, max_attempts + 1):
            now = loop.time()
            if self.phase != phase:
                return None
            if phase in ("arming", "armed") and now >= self._deadline:
                self._expire("driver")
                return None
            if phase == "armed" and link.expired_epoch == self._epoch:
                self._expire("thymio")
                return None
            remaining = deadline - now
            if phase in ("arming", "armed"):
                remaining = min(remaining, self._deadline - now)
            if remaining <= 0:
                break
            attempts = attempt
            try:
                ack = await link.exchange(name, data, key, timeout=min(attempt_timeout, remaining))
            except TimeoutError as error:
                last_error = error
                continue
            if name in ("sd_drive", "sd_stop") or attempt > 1:
                logger.info("TDM confirmado: %s marcha=%d seq=%d tentativa=%d/%d.",
                            name, key[1], key[2], attempt, max_attempts)
            return ack

        logger.warning("TDM sem confirmação: %s marcha=%d seq=%d após %d tentativa(s).",
                       name, key[1], key[2], attempts)
        if last_error is not None:
            raise last_error
        raise TimeoutError(f"O prazo para {name} expirou antes do envio.")

    async def _serve(self, link: ThymioLink):
        loop = asyncio.get_running_loop()
        next_probe = loop.time() + 0.1
        next_drive_at = loop.time()
        probe_seq = 0
        probe_misses = 0
        while True:
            self._wake.clear()
            link.poll()
            self.signals.poll()
            self.horn.poll()
            if self.phase in ("arming", "armed") and loop.time() >= self._deadline:
                self._expire("driver")
            elif self.phase == "armed" and link.expired_epoch == self._epoch:
                self._expire("thymio")

            if self.phase == "stopping":
                if await self._confirm(link, "sd_stop", [self._epoch], (3, self._epoch, 0)) != (0, 0, 0):
                    raise RuntimeError("O Thymio não confirmou a paragem.")
                self._clear_motion()
                self.targets = (0, 0)
                self.phase = "idle"
                logger.info("Paragem confirmada pelo Thymio: %s", self.stop_reason)
                self.changed()
            elif self._closing:
                return
            elif self.phase == "arming" and self._latest is not None:
                # Start the radio lease only after the first valid Driver input.
                self._epoch += 1
                self._seq = 0
                if self._epoch > 32767:
                    raise RuntimeError("É necessário reiniciar o canal TDM antes de armar.")
                try:
                    ack = await self._confirm(link, "sd_arm", [self._epoch], (1, self._epoch, 0))
                except TimeoutError as error:
                    # As rodas só se mexem com sd_drive confirmado; se a autorização chegou,
                    # o watchdog do robô desarma-a em 0,3 s. Não é preciso recarregar o programa.
                    if self.phase == "arming":
                        logger.warning("Autorização sem confirmação: %s", error)
                        self._clear_motion()
                        self.phase = "idle"
                        self.stop_reason = "arm-unconfirmed"
                        self.detail = "Autorização sem confirmação. Tenta novamente."
                        self.changed()
                    continue
                if self.phase != "arming":
                    continue
                if ack != (self._epoch, 0, 0):
                    raise RuntimeError("O Thymio não confirmou a autorização com as rodas a zero.")
                if loop.time() >= self._deadline:
                    self._expire("driver")
                    continue
                next_drive_at = loop.time()
                self.phase = "armed"
                self.changed()
            elif self.phase == "armed" and self._latest is not None and loop.time() >= next_drive_at:
                # The phone can update faster than the radio. Send only its
                # latest targets and leave time for the matching confirmation.
                targets = self._latest
                # As rodas têm o mesmo sentido. A soma indica esse sentido,
                # mesmo que um dos alvos tenha sido arredondado para zero.
                if self.targets is not None and sum(self.targets) * sum(targets) < 0:
                    # Confirma o neutro antes de voltar a ler o comando mais recente.
                    targets = (0, 0)
                else:
                    self._latest = None
                next_drive_at = loop.time() + self.DRIVE_INTERVAL_SECONDS
                if self._seq > 32767:
                    self.stop(self.owner, "sequence-limit")
                    continue
                seq = self._seq
                self._seq += 1
                self._inflight = targets
                try:
                    if self._stop_for_obstacle():
                        continue
                    ack = await self._confirm(link, "sd_drive", [self._epoch, seq, *targets], (2, self._epoch, seq))
                except TimeoutError as error:
                    if self.phase == "armed":
                        self.detail = str(error)
                        self.stop(self.owner, "thymio-link-lost")
                    continue
                finally:
                    self._inflight = None
                if self.phase != "armed":
                    continue
                if ack != (self._epoch, *targets):
                    raise RuntimeError("Os alvos confirmados pelo Thymio não correspondem ao comando.")
                if self.targets != targets:
                    self.targets = targets
                    if not self._stop_for_obstacle():
                        self.changed()
            elif self.phase in ("idle", "arming", "armed") and self.horn.due():
                seq, active = self.horn.packet()
                try:
                    await link.send_horn(seq, active)
                except (TimeoutError, RuntimeError) as error:
                    logger.debug("Buzina sem confirmação de envio: %s", error)
            elif self.phase in ("idle", "arming", "armed") and self.signals.due():
                seq, side = self.signals.packet()
                try:
                    await link.send_signal(seq, side)
                except (TimeoutError, RuntimeError) as error:
                    logger.debug("Pisca sem confirmação de envio: %s", error)
            elif self.phase in ("idle", "unavailable") and loop.time() >= next_probe:
                probe_seq = (probe_seq + 1) % 32768
                try:
                    targets = await link.probe(probe_seq)
                except TimeoutError as error:
                    probe_misses += 1
                    if probe_misses >= 2 or self.phase == "stopping":
                        raise
                    if self.phase == "arming":
                        self._clear_motion()
                    self.phase = "unavailable"
                    self.detail = str(error)
                    self.targets = None
                    self.changed()
                    logger.warning("Consulta TDM sem resposta. Nova consulta antes de religar: %s", error)
                else:
                    if targets != (0, 0, 0):
                        raise RuntimeError("O Thymio reportou movimento sem autorização.")
                    probe_misses = 0
                    if self.phase == "unavailable":
                        self.phase = "idle"
                        self.detail = ""
                        self.targets = (0, 0)
                        self.changed()
                next_probe = loop.time() + 0.25
            else:
                try:
                    await asyncio.wait_for(self._wake.wait(), timeout=0.01)
                except asyncio.TimeoutError:
                    pass
