"""Validated proximity samples; no motor commands or connection side effects."""

from time import monotonic

DEFAULT_PROXIMITY_REFERENCE = 5000
SENSOR_STALE_MS = 1000


class ProximityTelemetry:
    def __init__(self, reference=DEFAULT_PROXIMITY_REFERENCE, clock=monotonic):
        if type(reference) is not int or not 1 <= reference <= 32767:
            raise ValueError("A referência de proximidade deve ser um inteiro entre 1 e 32767.")
        self.reference = reference
        self.clock = clock
        self.raw = None
        self.received_at = None

    def update(self, raw):
        if (not isinstance(raw, (list, tuple)) or len(raw) != 7
                or any(type(value) is not int or not 0 <= value <= 32767 for value in raw)):
            return False
        self.raw = list(raw)
        self.received_at = self.clock()
        return True

    def clear(self):
        self.raw = None
        self.received_at = None

    def snapshot(self):
        age = None if self.received_at is None else max(0, (self.clock() - self.received_at) * 1000)
        return {
            "type": "sensors", "reference": self.reference, "staleAfterMs": SENSOR_STALE_MS,
            "ageMs": age, "raw": None if self.raw is None else list(self.raw),
            "percent": None if self.raw is None else [min(100, value * 100 / self.reference) for value in self.raw],
        }
