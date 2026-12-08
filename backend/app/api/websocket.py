import logging
from asyncio import Queue
from time import monotonic, time

from anyio import CancelScope, create_task_group
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from ..session.manager import Session, SessionManager
from ..video.preview import PreviewRelay
from ..video.signaling import parse_signal
from .protocol import (
    CLIENT_ROLES, HIGH_BEAM_STATES, ROLES, SESSION_ID_PATTERN, VIDEO_STATES, decode_client_message, parse_drive, parse_motion_sample,
    parse_stop_detection, parse_traffic_detection,
)

router = APIRouter()
logger = logging.getLogger("uvicorn.error").getChild("motion")
INPUT_STOP_CAUSES = ("orientation-changed", "reading-expired", "page-hidden", "focus-lost")


async def send_messages(
    websocket: WebSocket,
    participant: Queue[dict[str, object]],
    cancel_scope: CancelScope,
) -> None:
    try:
        while True:
            message = await participant.get()
            if message.get("type") == "sensors":
                message = dict(message)
                queued_at = message.pop("_queuedAt", monotonic())
                if message.get("ageMs") is not None:
                    message["ageMs"] += max(0, (monotonic() - queued_at) * 1000)
            await websocket.send_json(message)
    except WebSocketDisconnect:
        cancel_scope.cancel()


async def reject(websocket: WebSocket, code: str) -> None:
    await websocket.send_json({"type": "error", "code": code})
    await websocket.close(code=status.WS_1008_POLICY_VIOLATION)


def handle_control(
    message: dict, session: Session, participant: Queue[dict[str, object]],
    *, secure: bool, session_id: str,
) -> str | None:
    kind = message["type"]
    if kind == "horn":
        if type(message.get("active")) is not bool or message.get("sound", "music") not in ("music", "horn"):
            return "invalid-message"
        if not secure:
            participant.put_nowait({"type": "error", "code": "https-required", "recoverable": True,
                                    "command": kind})
            return None
        accepted = session.set_horn(message["active"], message.get("sound", "music"))
    elif kind == "turn-signal":
        if message.get("side") not in ("off", "left", "right", "both"):
            return "invalid-message"
        if not secure:
            participant.put_nowait({"type": "error", "code": "https-required", "recoverable": True,
                                    "command": kind})
            return None
        accepted = session.set_turn_signal(message["side"])
    elif kind == "arm" and message.get("control") in ("tilt", "pedals"):
        if not secure:
            participant.put_nowait({
                "type": "error", "code": "https-required", "recoverable": True, "command": "arm",
            })
            return None
        accepted = session.arm()
    elif kind == "drive":
        drive = parse_drive(message)
        if drive is None:
            return "invalid-message"
        accepted = session.drive(*drive)
        if accepted:
            session.last_drive_at = int(time() * 1000)
            session.monitor_changed()
    elif kind == "stop" and message.get("reason") in ("operator", "input-unavailable"):
        accepted = session.stop(message["reason"])
        if accepted:
            if message["reason"] == "input-unavailable":
                cause = message.get("inputCause")
                logger.info("Paragem por entrada indisponível: sessao=%s causa=%s",
                            session_id, cause if cause in INPUT_STOP_CAUSES else "unknown")
            return None
    else:
        return "invalid-message"

    if not accepted:
        participant.put_nowait({"type": "error", "code": "invalid-message", "recoverable": True, "command": kind})
    return None


async def receive_messages(
    websocket: WebSocket, session_id: str, role: str, session: Session, preview: PreviewRelay | None
) -> str | None:
    participant = session.participants[role]
    received = 0
    latest_seq = -1
    last_report = float("-inf")

    while True:
        frame = await websocket.receive()
        if frame["type"] == "websocket.disconnect":
            return None

        message = decode_client_message(frame.get("text"))
        if message is None:
            return "invalid-message"
        kind = message["type"]
        if role not in CLIENT_ROLES.get(kind, ()):
            return "forbidden-message"
        if kind in ("arm", "drive", "stop", "turn-signal", "horn"):
            error = handle_control(
                message, session, participant,
                secure=websocket.url.scheme == "wss", session_id=session_id,
            )
            if error is not None:
                return error
            continue
        if kind == "high-beam":
            if type(message.get("active")) is not bool:
                return "invalid-message"
            session.set_high_beam(message["active"])
            continue
        if kind == "high-beam-status":
            if message.get("state") not in HIGH_BEAM_STATES:
                return "invalid-message"
            session.report_high_beam(message["state"])
            continue
        if kind == "camera-status":
            streaming = message.get("streaming")
            if not isinstance(streaming, bool):
                return "invalid-message"
            session.set_camera_streaming(streaming)
            if not streaming and preview is not None:
                preview.camera_stopped(session_id, participant)
            continue
        if kind == "stop-detection":
            detection = parse_stop_detection(message)
            if detection is None:
                return "invalid-message"
            session.report_stop_detection(*detection)
            continue
        if kind == "traffic-detection":
            detection = parse_traffic_detection(message)
            if detection is None:
                return "invalid-message"
            session.report_traffic_detection(*detection)
            continue
        if kind.startswith("preview-"):
            if preview is not None:
                preview.receive_camera(session_id, participant, message)
            continue
        if kind == "video-status":
            pair_id, state = message.get("pairId"), message.get("state")
            if not isinstance(pair_id, str) or not pair_id or state not in VIDEO_STATES:
                return "invalid-message"
            if session.camera_streaming and pair_id == session.pair_id and state != session.driver_video:
                session.driver_video = state
                session.monitor_changed()
            continue
        if kind != "motion-sample":
            signal = parse_signal(message)
            if signal is None:
                return "invalid-message"
            session.relay_signal(role, signal)
            continue

        sample = parse_motion_sample(message)
        if sample is None or sample[0] <= latest_seq:
            return "invalid-message"

        latest_seq, latest_rates = sample
        received += 1
        session.driver_motion = {
            "received": received,
            "at": int(time() * 1000),
            "rotationRate": latest_rates,
        }
        session.monitor_changed()
        received_at = monotonic()
        if received_at - last_report >= 1:
            last_report = received_at
            logger.info(
                "Giroscopio sessao=%s recebidas=%d alpha=%s beta=%s gamma=%s (graus/s)",
                session_id, received, latest_rates["alpha"], latest_rates["beta"], latest_rates["gamma"],
            )
            participant.put_nowait({"type": "motion-ack", "seq": latest_seq, "received": received})


@router.websocket("/ws/{session_id}/{role}")
async def session_websocket(websocket: WebSocket, session_id: str, role: str) -> None:
    await websocket.accept()
    try:
        if SESSION_ID_PATTERN.fullmatch(session_id) is None:
            await reject(websocket, "invalid-session-id")
            return
        if role not in ROLES:
            await reject(websocket, "invalid-role")
            return

        manager: SessionManager = websocket.app.state.sessions
        session = manager.join(session_id, role)
        if session is None:
            await reject(websocket, "role-in-use")
            return

        participant = session.participants[role]
        error = None
        try:
            async with create_task_group() as tasks:
                tasks.start_soon(send_messages, websocket, participant, tasks.cancel_scope)
                error = await receive_messages(websocket, session_id, role, session, manager.preview)
                tasks.cancel_scope.cancel()
        finally:
            if role == "camera" and manager.preview is not None:
                manager.preview.camera_stopped(session_id, participant)
            manager.leave(session_id, role, participant)

        if error is not None:
            await reject(websocket, error)
    except WebSocketDisconnect:
        pass
