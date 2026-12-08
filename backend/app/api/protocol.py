import json
import re
from math import isfinite

SESSION_ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9-]{0,31}")
ROLES = ("driver", "camera")
CLIENT_ROLES = {
    "motion-sample": ("driver",),
    "arm": ("driver",),
    "drive": ("driver",),
    "stop": ("driver",),
    "turn-signal": ("driver",),
    "horn": ("driver",),
    "high-beam": ("driver",),
    "high-beam-status": ("camera",),
    "camera-status": ("camera",),
    "stop-detection": ("camera",),
    "traffic-detection": ("camera",),
    "video-status": ("driver",),
    "offer": ("camera",),
    "answer": ("driver",),
    "ice-candidate": ROLES,
    "preview-offer": ("camera",),
    "preview-ice-candidate": ("camera",),
    "preview-failed": ("camera",),
}
VIDEO_STATES = ("playing", "stalled", "blocked", "failed")
TRAFFIC_LIGHT_COLORS = ("red", "yellow", "green")
HIGH_BEAM_STATES = ("on", "off", "unsupported", "failed")
MESSAGE_LIMITS = {
    "offer": 64 * 1024, "answer": 64 * 1024, "ice-candidate": 4 * 1024,
    "preview-offer": 64 * 1024, "preview-answer": 64 * 1024, "preview-ice-candidate": 4 * 1024,
}


def decode_client_message(text: str | None) -> dict | None:
    if text is None or len(text) > max(MESSAGE_LIMITS.values()):
        return None
    try:
        message = json.loads(text)
    except (ValueError, RecursionError):
        return None
    if not isinstance(message, dict) or not isinstance(message.get("type"), str):
        return None
    limit = MESSAGE_LIMITS.get(message["type"])
    if limit is None:
        return message if len(text) <= 1024 else None
    if len(text.encode("utf-8")) > limit:
        return None
    return message


def parse_motion_sample(message: dict) -> tuple[int, dict[str, float | None]] | None:
    seq = message.get("seq")
    rotation = message.get("rotationRate")
    axes = ("alpha", "beta", "gamma")
    if type(seq) is not int or seq < 0 or not isinstance(rotation, dict):
        return None
    if rotation.keys() != set(axes):
        return None

    rates: dict[str, float | None] = {}
    for axis in axes:
        value = rotation[axis]
        if value is None:
            rates[axis] = None
            continue
        try:
            if type(value) not in (int, float) or not isfinite(value):
                return None
            rates[axis] = float(value)
        except OverflowError:
            return None
    return (seq, rates) if any(value is not None for value in rates.values()) else None


def parse_drive(message: dict) -> tuple[str, int, float, float] | None:
    arm_id, seq = message.get("armId"), message.get("seq")
    throttle, steering = message.get("throttle"), message.get("steering")
    if not isinstance(arm_id, str) or not arm_id or type(seq) is not int or seq < 0:
        return None
    if type(throttle) not in (int, float) or not -1 <= throttle <= 1:
        return None
    if type(steering) not in (int, float) or not -1 <= steering <= 1:
        return None
    return arm_id, seq, float(throttle), float(steering)


def parse_stop_detection(message: dict) -> tuple[str, bool, float] | None:
    capture_id, active, score = message.get("captureId"), message.get("active"), message.get("score")
    if not isinstance(capture_id, str) or not 1 <= len(capture_id) <= 64 or type(active) is not bool:
        return None
    try:
        if type(score) not in (int, float) or not isfinite(score) or not 0 <= score <= 1:
            return None
    except OverflowError:
        return None
    if (active and score < 0.4) or (not active and score != 0):
        return None
    return capture_id, active, float(score)


def parse_traffic_detection(message: dict) -> tuple | None:
    stop = message.get("stop")
    if not isinstance(stop, dict):
        return None
    parsed_stop = parse_stop_detection({"captureId": message.get("captureId"),
                                        "active": stop.get("active"), "score": stop.get("score")})
    seq = message.get("seq")
    if parsed_stop is None or type(seq) is not int or not 0 <= seq <= 9007199254740991:
        return None
    light = message.get("trafficLight")
    if light is not None:
        light = parse_traffic_light(light)
        if light is None:
            return None
    crossing = message.get("crossing")
    if not isinstance(crossing, dict) or any(type(crossing.get(key)) is not bool for key in ("sign", "stripes")):
        return None
    capture_id, active, score = parsed_stop
    return capture_id, seq, active, score, light, {"sign": crossing["sign"], "stripes": False}


def parse_traffic_light(light: object) -> dict | None:
    if not isinstance(light, dict):
        return None
    score = light.get("score")
    if type(score) not in (int, float) or not 0.4 <= score <= 1:
        return None
    if not light.keys() & {"color", "box", "size", "trackId"}:
        return {"score": float(score)}

    color, box, size, track_id = (light.get(key) for key in ("color", "box", "size", "trackId"))
    if color not in TRAFFIC_LIGHT_COLORS or not isinstance(box, dict):
        return None
    if type(size) not in (int, float) or not 0 < size <= 1:
        return None
    if type(track_id) is not int or not 1 <= track_id <= 9007199254740991:
        return None
    bounds = {axis: box.get(axis) for axis in ("x", "y", "width", "height")}
    if any(type(value) not in (int, float) or not 0 <= value <= 1 for value in bounds.values()):
        return None
    x, y, width, height = bounds.values()
    if not 0 < width <= size + 1e-9 or not 0 < height <= size + 1e-9:
        return None
    if x + width > 1 + 1e-9 or y + height > 1 + 1e-9:
        return None
    return {"score": float(score), "color": color, "box": bounds, "size": size, "trackId": track_id}


def session_status(
    *,
    driver_connected: bool,
    camera_connected: bool,
    camera_streaming: bool,
    pair_id: str | None,
    robot: dict,
    capture_id: str | None,
    stop_alert: dict | None,
    traffic_light_alert: dict | None = None,
    crossing_alert: dict | None = None,
    traffic_light_blocked: bool = False,
    high_beam: dict | None = None,
) -> dict[str, object]:
    return {
        "type": "status",
        "driverConnected": driver_connected,
        "cameraConnected": camera_connected,
        "cameraStreaming": camera_streaming,
        "pairId": pair_id,
        "robot": robot,
        "captureId": capture_id,
        "stopAlert": stop_alert,
        "trafficLightAlert": traffic_light_alert,
        "trafficLightBlocked": traffic_light_blocked,
        "crossingAlert": crossing_alert,
        "highBeam": high_beam or {"requested": False, "state": "off"},
    }
