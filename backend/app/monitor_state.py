"""Estado e log publicados pelo painel local."""

from asyncio import Event, Lock, sleep
from dataclasses import dataclass
from os import fstat
from pathlib import Path
from time import time

from starlette.concurrency import run_in_threadpool

from .session.manager import SessionManager

LOG_LINE_COUNT = 30
LOG_READ_LIMIT = 256 * 1024
LOG_INTERVAL = 0.5


def log_lines(data: bytes) -> list[str]:
    if not data:
        return []
    body = data[:-1] if data.endswith(b"\n") else data
    lines = body.rsplit(b"\n", LOG_LINE_COUNT)
    return [line.rstrip(b"\r").decode("utf-8", errors="replace") for line in lines[-LOG_LINE_COUNT:]]


@dataclass(frozen=True)
class BenchLog:
    report: dict
    identity: tuple[int, int] | None = None
    offset: int = 0
    data: bytes = b""

    def change_from(self, previous: "BenchLog") -> dict | None:
        if self == previous:
            return None
        reset = {"kind": "replace", "value": self.report}
        end = previous.offset + len(previous.data)
        if (
            self.identity is None or self.identity != previous.identity
            or not previous.data.endswith(b"\n") and end != 0
            or not previous.offset <= self.offset <= end < self.offset + len(self.data)
        ):
            return reset
        split = end - self.offset
        if (split == 0 and end != 0) or previous.data[self.offset - previous.offset:] != self.data[:split]:
            return reset
        added = log_lines(self.data[split:])
        before, after = previous.report["lines"], self.report["lines"]
        drop = len(before) + len(added) - len(after)
        if not 0 <= drop <= len(before) or before[drop:] + added != after:
            return reset
        return {
            "kind": "append", "drop": drop, "lines": added,
            "modifiedAt": self.report["modifiedAt"], "limited": self.report["limited"],
        }


def read_log(path: Path) -> BenchLog:
    # Reopen by path so replacements and a file created later are detected.
    try:
        with path.open("rb") as log:
            metadata = fstat(log.fileno())
            offset = max(0, metadata.st_size - LOG_READ_LIMIT)
            first_incomplete = False
            if offset:
                log.seek(offset - 1)
                first_incomplete = log.read(1) != b"\n"
            data = log.read(min(LOG_READ_LIMIT, metadata.st_size - offset))
    except FileNotFoundError:
        return BenchLog({"state": "missing", "source": path.name, "lines": []})
    except OSError:
        return BenchLog({"state": "unreadable", "source": path.name, "lines": []})

    count = data.count(b"\n") + int(bool(data) and not data.endswith(b"\n"))
    limited = offset > 0 and (count < LOG_LINE_COUNT or (count == LOG_LINE_COUNT and first_incomplete))
    return BenchLog(
        {"state": "ready", "source": path.name, "lines": log_lines(data),
         "modifiedAt": int(metadata.st_mtime * 1000), "limited": limited},
        (metadata.st_dev, metadata.st_ino), offset, data,
    )


def read_bench_log(path: Path) -> dict:
    return read_log(path).report


def timestamp() -> int:
    return int(time() * 1000)


@dataclass(frozen=True)
class PanelState:
    robot_mode: str
    robot: dict | None
    sessions: dict[str, dict]
    log: BenchLog

    def snapshot(self) -> dict:
        return {
            "type": "snapshot", "updatedAt": timestamp(), "robotMode": self.robot_mode,
            "robot": self.robot, "sessions": list(self.sessions.values()), "log": self.log.report,
        }

    def delta_from(self, previous: "PanelState") -> dict | None:
        changed = {}
        if self.robot != previous.robot:
            changed["robot"] = self.robot
        upsert = [session for key, session in self.sessions.items() if previous.sessions.get(key) != session]
        removed = sorted(previous.sessions.keys() - self.sessions.keys())
        if upsert or removed:
            changed["sessions"] = {"upsert": upsert, "remove": removed}
        log = self.log.change_from(previous.log)
        if log is not None:
            changed["log"] = log
        return {"type": "delta", "updatedAt": timestamp(), **changed} if changed else None


class MonitorUpdates:
    def __init__(self, manager: SessionManager, mode: str, log_path: Path):
        self.manager = manager
        self.mode = mode
        self.log_path = log_path
        self.log = BenchLog({"state": "missing", "source": log_path.name, "lines": []})
        self.log_lock = Lock()
        self.subscribers: set[Event] = set()

    def changed(self) -> None:
        for subscriber in self.subscribers:
            subscriber.set()

    def state(self) -> PanelState:
        physical = self.manager.physical
        return PanelState(
            self.mode, physical.status() if physical else None,
            {session["id"]: session for session in self.manager.monitor_sessions()}, self.log,
        )

    async def refresh_log(self) -> None:
        async with self.log_lock:
            log = await run_in_threadpool(read_log, self.log_path)
            if self.log != log:
                self.log = log
                self.changed()

    async def watch_log(self) -> None:
        while True:
            await sleep(LOG_INTERVAL)
            await self.refresh_log()
