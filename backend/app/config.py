"""Configuração do Thymio Wireless."""

from dataclasses import dataclass
from os import environ
from pathlib import Path

from dotenv import dotenv_values

MAX_WHEEL_TARGET = 200
ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


@dataclass(frozen=True)
class Settings:
    node_id: str
    base_speed: int = 40

    @classmethod
    def from_env(cls):
        values = {**dotenv_values(ENV_PATH, interpolate=False), **environ}
        if values.get("SMARTDRIVE_ROBOT_MODE", "thymio") != "thymio":
            raise ValueError(
                "O SmartDrive só suporta o Thymio Wireless. Remove SMARTDRIVE_ROBOT_MODE "
                "e define SMARTDRIVE_TDM_NODE_ID."
            )
        node = (values.get("SMARTDRIVE_TDM_NODE_ID") or "").strip()
        if not node:
            raise ValueError("Define SMARTDRIVE_TDM_NODE_ID com o ID do Thymio Wireless no TDM.")
        speed_error = f"SMARTDRIVE_THYMIO_BASE_SPEED deve ser um inteiro entre 40 e {MAX_WHEEL_TARGET}."
        try:
            speed = int(values.get("SMARTDRIVE_THYMIO_BASE_SPEED", "40"))
        except (TypeError, ValueError) as error:
            raise ValueError(speed_error) from error
        if not 40 <= speed <= MAX_WHEEL_TARGET:
            raise ValueError(speed_error)
        return cls(node, speed)
