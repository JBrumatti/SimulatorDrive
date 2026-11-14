"""Validar e encaminhar ofertas, respostas e candidatos ICE entre os pares."""


def parse_signal(message: dict) -> dict[str, object] | None:
    kind = message["type"]
    pair_id = message.get("pairId")
    if not isinstance(pair_id, str) or not 0 < len(pair_id) <= 64:
        return None

    if kind in ("offer", "answer"):
        sdp = message.get("sdp")
        if not isinstance(sdp, str) or not sdp.strip():
            return None
        return {"type": kind, "pairId": pair_id, "sdp": sdp}

    candidate = message.get("candidate")
    if not isinstance(candidate, dict) or not isinstance(candidate.get("candidate"), str):
        return None
    mid = candidate.get("sdpMid")
    index = candidate.get("sdpMLineIndex")
    fragment = candidate.get("usernameFragment")
    if mid is not None and not isinstance(mid, str):
        return None
    if index is not None and (type(index) is not int or not 0 <= index <= 65535):
        return None
    if mid is None and index is None:
        return None
    if fragment is not None and not isinstance(fragment, str):
        return None
    return {
        "type": kind,
        "pairId": pair_id,
        "candidate": {
            "candidate": candidate["candidate"],
            "sdpMid": mid,
            "sdpMLineIndex": index,
            "usernameFragment": fragment,
        },
    }
