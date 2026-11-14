"""Arbitragem e envio de comandos para um único Thymio físico."""

import asyncio
import logging
from collections.abc import Callable
from uuid import uuid4

from .thymio import ThymioLink, connect_tdm

logger = logging.getLogger(__name__)


def bench_targets(base: int, steering: float) -> tuple[int, int]:
    delta = round(min(20, 60 - base) * steering)
    return base + delta, base - delta


class PhysicalController:
    WATCHDOG_SECONDS = 0.3

    def __init__(
        self, node_id: str, base_speed: int, changed: Callable[[], None], connect=connect_tdm,
    ):
        self.node_id = node_id
        self.base_speed = base_speed
        self.changed = changed
        self.connect = connect
        self.phase = "unavailable"
        self.detail = "A procurar o Thymio no TDM local."
        self.targets: tuple[int, int] | None = None
        self.stop_reason: str | None = None
        self.owner = None
        self.arm_id: str | None = None
        self._latest: tuple[int, int] | None = None
        self._latest_seq = -1
        self._deadline = 0.0
        self._epoch = 0
        self._seq = 0
        self._wake = asyncio.Event()
        self._closing = False

    def status(self) -> dict:
        left, right = self.targets if self.targets is not None else (None, None)
        return {
            "mode": "thymio", "left": left, "right": right, "stopReason": self.stop_reason,
            "phase": self.phase, "detail": self.detail,
        }

    def arm(self, session) -> bool:
        if self.phase != "idle":
            return False
        self.owner = session
        self.phase = "arming"
        self.stop_reason = None
        self._wake.set()
        self.changed()
        return True

    def drive(self, session, arm_id: str, seq: int, steering: float) -> bool:
        if self.phase != "armed" or self.owner is not session or self.arm_id != arm_id:
            return False
        now = asyncio.get_running_loop().time()
        if now >= self._deadline:
            self.stop(session, "watchdog-timeout")
            return False
        if seq <= self._latest_seq or (self._latest_seq == -1 and seq != 0):
            return False
        self._latest_seq = seq
        self._deadline = now + self.WATCHDOG_SECONDS
        self._latest = bench_targets(self.base_speed, steering)
        self._wake.set()
        return True

    def stop(self, session, reason: str) -> bool:
        if self.phase == "idle":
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
        self.stop_reason = reason
        self.phase = "stopping"
        self._wake.set()
        self.changed()
        return True

    def _clear_motion(self):
        self.owner = None
        self.arm_id = None
        self._latest = None

    def close(self):
        if self.owner is not None:
            self.stop(self.owner, "server-shutdown")
        self._closing = True
        self._wake.set()

    async def run(self):
        while not self._closing:
            try:
                with self.connect() as client:
                    link = await ThymioLink.open(client, self.node_id)
                    self._epoch = 0
                    if await link.exchange("sd_probe", [0], (4, 0, 0)) != (0, 0, 0):
                        raise RuntimeError("O programa local não confirmou alvos a zero.")
                    self.phase = "idle"
                    self.detail = ""
                    self.targets = (0, 0)
                    self.changed()
                    try:
                        await self._serve(link)
                    finally:
                        if self.owner is not None:
                            try:
                                await link.exchange("sd_stop", [self._epoch], (3, self._epoch, 0))
                            except Exception:
                                logger.debug("Paragem de encerramento sem confirmação.", exc_info=True)
            except Exception as error:
                was_moving = self.owner is not None or self.phase == "unconfirmed"
                self._clear_motion()
                self.phase = "unconfirmed" if was_moving else "unavailable"
                self.targets = None
                self.detail = str(error) or "O Thymio deixou de responder dentro do prazo."
                if was_moving and not self.stop_reason:
                    self.stop_reason = "thymio-link-lost"
                logger.warning("Thymio indisponível: %s", self.detail)
                self.changed()
                if not self._closing:
                    await asyncio.sleep(1)

    async def _serve(self, link: ThymioLink):
        loop = asyncio.get_running_loop()
        next_probe = loop.time() + 0.1
        probe_seq = 0
        while True:
            self._wake.clear()
            link.poll()
            if self.phase == "armed" and (
                loop.time() >= self._deadline or link.expired_epoch == self._epoch
            ):
                self.stop(self.owner, "watchdog-timeout")

            if self.phase == "stopping":
                if await link.exchange("sd_stop", [self._epoch], (3, self._epoch, 0)) != (0, 0, 0):
                    raise RuntimeError("O Thymio não confirmou a paragem.")
                self._clear_motion()
                self.targets = (0, 0)
                self.phase = "idle"
                logger.info("Paragem confirmada pelo Thymio: %s", self.stop_reason)
                self.changed()
            elif self._closing:
                return
            elif self.phase == "arming":
                self._epoch += 1
                self._seq = 0
                if self._epoch > 32767:
                    raise RuntimeError("É necessário reiniciar o canal TDM antes de armar.")
                ack = await link.exchange("sd_arm", [self._epoch], (1, self._epoch, 0))
                if ack != (self._epoch, 0, 0):
                    raise RuntimeError("O Thymio não confirmou a autorização com as rodas a zero.")
                if self.phase == "arming":
                    self.arm_id = uuid4().hex
                    self._latest_seq = -1
                    self._deadline = loop.time() + self.WATCHDOG_SECONDS
                    self.phase = "armed"
                    self.changed()
            elif self.phase == "armed" and self._latest is not None:
                targets, self._latest = self._latest, None
                if self._seq > 32767:
                    self.stop(self.owner, "sequence-limit")
                    continue
                seq = self._seq
                self._seq += 1
                ack = await link.exchange("sd_drive", [self._epoch, seq, *targets], (2, self._epoch, seq))
                if ack != (self._epoch, *targets):
                    raise RuntimeError("Os alvos confirmados pelo Thymio não correspondem ao comando.")
                if self.phase == "armed" and self.targets != targets:
                    self.targets = targets
                    self.changed()
            elif self.phase == "idle" and loop.time() >= next_probe:
                probe_seq = (probe_seq + 1) % 32768
                if await link.exchange("sd_probe", [probe_seq], (4, probe_seq, 0)) != (0, 0, 0):
                    raise RuntimeError("O Thymio reportou movimento sem autorização.")
                next_probe = loop.time() + 0.25
            else:
                try:
                    await asyncio.wait_for(self._wake.wait(), timeout=0.01)
                except asyncio.TimeoutError:
                    pass
