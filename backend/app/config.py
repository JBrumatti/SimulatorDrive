"""Configuração do Thymio físico, por USB ou Wireless."""

from dataclasses import dataclass
from os import environ
from pathlib import Path

from dotenv import dotenv_values

from .robot.proximity import DEFAULT_PROXIMITY_REFERENCE

MAX_WHEEL_TARGET = 500
DEFAULT_TRAFFIC_LIGHT_MIN_SIZE = 0.12
ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


@dataclass(frozen=True)
class Settings:
    node_id: str
    base_speed: int = 40
    proximity_reference: int = DEFAULT_PROXIMITY_REFERENCE
    connection: str = "wireless"
    traffic_light_min_size: float = DEFAULT_TRAFFIC_LIGHT_MIN_SIZE

    @classmethod
    def from_env(cls, connection: str | None = None):
        values = {**dotenv_values(ENV_PATH, interpolate=False), **environ}
        if values.get("SMARTDRIVE_ROBOT_MODE", "thymio") != "thymio":
            raise ValueError(
                "O SmartDrive suporta Thymio físico. Remove SMARTDRIVE_ROBOT_MODE "
                "e escolhe a ligação USB ou Wireless no arranque."
            )
        connection = (connection or values.get("SMARTDRIVE_THYMIO_CONNECTION") or "ask").strip().lower()
        if connection not in ("ask", "usb", "wireless"):
            raise ValueError("SMARTDRIVE_THYMIO_CONNECTION deve ser ask, usb ou wireless.")
        node = (values.get(f"SMARTDRIVE_TDM_{connection.upper()}_NODE_ID") or "").strip()
        if not node and connection == "wireless":
            node = (values.get("SMARTDRIVE_TDM_NODE_ID") or "").strip()
        speed_error = f"SMARTDRIVE_THYMIO_BASE_SPEED deve ser um inteiro entre 40 e {MAX_WHEEL_TARGET}."
        try:
            speed = int(values.get("SMARTDRIVE_THYMIO_BASE_SPEED", "40"))
        except (ValueError, TypeError):
            raise ValueError(speed_error) from None
        if not 40 <= speed <= MAX_WHEEL_TARGET:
            raise ValueError(speed_error)
        try:
            reference = int(values.get("SMARTDRIVE_PROXIMITY_REFERENCE", str(DEFAULT_PROXIMITY_REFERENCE)))
        except (ValueError, TypeError):
            raise ValueError("SMARTDRIVE_PROXIMITY_REFERENCE deve ser um inteiro entre 1 e 32767.") from None
        if not 1 <= reference <= 32767:
            raise ValueError("SMARTDRIVE_PROXIMITY_REFERENCE deve estar entre 1 e 32767.")
        size_error = "SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE deve ser um número maior que 0 e até 1."
        try:
            light_min_size = float(values.get("SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE", str(DEFAULT_TRAFFIC_LIGHT_MIN_SIZE)))
        except (ValueError, TypeError):
            raise ValueError(size_error) from None
        if not 0 < light_min_size <= 1:
            raise ValueError(size_error)
        return cls(node, speed, reference, connection=connection, traffic_light_min_size=light_min_size)
