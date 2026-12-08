"""Playback lease with a stable request sequence, independent of motor commands."""
from time import monotonic

SOUNDS = {"music": 1, "horn": 2}


class HornPlayback:
    def __init__(self, changed, clock=monotonic):
        self.changed = changed
        self.clock = clock
        self.owner = None
        self.requested = False
        self.active = False
        self.sound = None
        self.error = None
        self.seq = 0
        self.next_send = float("inf")
        self.last_ack = None
        self.requested_at = None

    def request(self, owner, active, sound="music"):
        if sound not in SOUNDS:
            raise ValueError(sound)
        if not active and not self.requested:
            return
        if active and self.requested and self.owner is owner and self.sound == sound == "music":
            return
        self.owner = owner if active else None
        self.requested = active
        self.sound = sound if active else None
        self.active = False
        self.error = None
        self.seq = (self.seq + 1) % 32768
        self.last_ack = None
        self.requested_at = self.clock()
        self.next_send = 0
        self.changed()

    def clear(self, owner=None):
        if owner is None or self.owner is owner:
            self.request(None, False)

    def acknowledge(self, seq, active, error):
        if seq != self.seq or (active and not self.requested):
            return
        before = self.requested, self.active, self.error
        self.last_ack = self.clock()
        self.active = bool(active) and not error
        self.error = "sd-missing" if error else None
        if not self.active:
            self.requested = False
            self.owner = None
            self.sound = None
            self.next_send = float("inf")
        if (self.requested, self.active, self.error) != before:
            self.changed()

    def poll(self):
        since = self.last_ack if self.last_ack is not None else self.requested_at
        if self.requested and since is not None and self.clock() - since > 1:
            self.request(None, False)
            self.error = "unconfirmed"
            self.changed()

    def due(self):
        return self.clock() >= self.next_send

    def packet(self):
        self.next_send = self.clock() + 0.25
        return self.seq, SOUNDS[self.sound] if self.requested else 0

    def unavailable(self):
        self.clear()
        self.next_send = float("inf")
