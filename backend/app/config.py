"""Configuração dos modos de controlo."""

from dataclasses import dataclass
from os import environ


@dataclass(frozen=True)
class Settings:
    robot_mode: str = "simulated"
    node_id: str = ""
    base_speed: int = 40

    @classmethod
    def from_env(cls):
        mode = environ.get("SMARTDRIVE_ROBOT_MODE", "simulated")
        if mode == "simulated":
            return cls()
        if mode != "thymio":
            raise ValueError("SMARTDRIVE_ROBOT_MODE deve ser simulated ou thymio.")
        node = environ.get("SMARTDRIVE_TDM_NODE_ID", "").strip()
        if not node:
            raise ValueError("Configura o ID do Thymio.")
        speed = int(environ.get("SMARTDRIVE_THYMIO_BASE_SPEED", "40"))
        if not 40 <= speed <= 55:
            raise ValueError("A velocidade base do Thymio deve estar entre 40 e 55.")
        return cls(mode, node, speed)
