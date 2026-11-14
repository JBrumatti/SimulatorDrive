import logging
from asyncio import Queue
from hmac import compare_digest
from time import monotonic

from anyio import CancelScope, create_task_group
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from ..session.manager import Session, SessionManager
from ..video.signaling import parse_signal
from .protocol import (
    CLIENT_ROLES, ROLES, SESSION_ID_PATTERN, decode_client_message, parse_drive, parse_motion_sample,
)

router = APIRouter()
logger = logging.getLogger("uvicorn.error").getChild("motion")


async def send_messages(
    websocket: WebSocket,
    participant: Queue[dict[str, object]],
    cancel_scope: CancelScope,
) -> None:
    try:
        while True:
            await websocket.send_json(await participant.get())
    except WebSocketDisconnect:
        cancel_scope.cancel()


async def reject(websocket: WebSocket, code: str) -> None:
    await websocket.send_json({"type": "error", "code": code})
    await websocket.close(code=status.WS_1008_POLICY_VIOLATION)


def handle_control(
    message: dict, session: Session, participant: Queue[dict[str, object]], operator_token: str,
    secure: bool,
) -> str | None:
    kind = message["type"]
    if kind == "arm" and message.get("control") == "tilt":
        if session.physical and not secure:
            participant.put_nowait({
                "type": "error", "code": "https-required", "recoverable": True, "command": "arm",
            })
            return None
        token = message.get("operatorToken")
        if session.physical and (
            not isinstance(token, str) or not compare_digest(token.encode(errors="surrogatepass"), operator_token.encode())
        ):
            participant.put_nowait({
                "type": "error", "code": "operator-unauthorized", "recoverable": True, "command": "arm",
            })
            return None
        accepted = session.arm()
    elif kind == "drive":
        drive = parse_drive(message)
        if drive is None:
            return "invalid-message"
        accepted = session.drive(*drive)
    elif kind == "stop" and message.get("reason") in ("operator", "input-unavailable"):
        accepted = session.stop(message["reason"])
        if accepted:
            return None
    else:
        return "invalid-message"

    if not accepted:
        participant.put_nowait({"type": "error", "code": "invalid-message", "recoverable": True, "command": kind})
    return None


async def receive_messages(
    websocket: WebSocket, session_id: str, role: str, session: Session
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
        if kind in ("arm", "drive", "stop"):
            error = handle_control(
                message, session, participant, websocket.app.state.settings.operator_token,
                secure=websocket.url.scheme == "wss",
            )
            if error is not None:
                return error
            continue
        if kind == "camera-status":
            streaming = message.get("streaming")
            if not isinstance(streaming, bool):
                return "invalid-message"
            session.set_camera_streaming(streaming)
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
                error = await receive_messages(websocket, session_id, role, session)
                tasks.cancel_scope.cancel()
        finally:
            manager.leave(session_id, role, participant)

        if error is not None:
            await reject(websocket, error)
    except WebSocketDisconnect:
        pass
