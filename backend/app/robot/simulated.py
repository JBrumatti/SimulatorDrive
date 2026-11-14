"""Registar os alvos das rodas em memória para testar o controlo sem hardware."""

from dataclasses import dataclass


@dataclass
class SimulatedRobot:
    left: float = 0
    right: float = 0

    def set_targets(self, left: float, right: float) -> bool:
        changed = (left, right) != (self.left, self.right)
        self.left = left
        self.right = right
        return changed
