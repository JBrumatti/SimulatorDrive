"""Configuração do Thymio Wireless."""

from dataclasses import dataclass
from os import environ

MAX_WHEEL_TARGET = 200


@dataclass(frozen=True)
class Settings:
    node_id: str
    base_speed: int = 40

    @classmethod
    def from_env(cls):
        if environ.get("SMARTDRIVE_ROBOT_MODE", "thymio") != "thymio":
            raise ValueError(
                "O SmartDrive só suporta o Thymio Wireless. Remove SMARTDRIVE_ROBOT_MODE "
                "e define SMARTDRIVE_TDM_NODE_ID."
            )
        node = environ.get("SMARTDRIVE_TDM_NODE_ID", "").strip()
        if not node:
            raise ValueError("Define SMARTDRIVE_TDM_NODE_ID com o ID do Thymio Wireless no TDM.")
        speed = int(environ.get("SMARTDRIVE_THYMIO_BASE_SPEED", "40"))
        if not 40 <= speed <= MAX_WHEEL_TARGET:
            raise ValueError(f"A velocidade base do Thymio deve estar entre 40 e {MAX_WHEEL_TARGET}.")
        return cls(node, speed)
