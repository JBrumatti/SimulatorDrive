"""Independent light lease: never arms or renews a motor command."""
from time import monotonic

SIDES = ("off", "left", "right", "both")


class TurnSignals:
    def __init__(self, changed, clock=monotonic):
        self.changed = changed
        self.clock = clock
        self.owner = None
        self.requested = "off"
        self.confirmed = "off"
        self.seq = 0
        self.next_send = float("inf")
        self.last_ack = None

    def request(self, owner, side):
        if side == self.requested and owner is self.owner:
            return
        self.owner = owner if side != "off" else None
        self.requested = side
        self.confirmed = "off"
        self.seq = (self.seq + 1) % 32768
        self.last_ack = None
        self.next_send = 0
        self.changed()

    def clear(self, owner=None):
        if owner is not None and self.owner is not owner:
            return
        if self.requested != "off" or self.confirmed != "off":
            self.request(None, "off")

    def acknowledge(self, seq, code):
        if seq != self.seq or SIDES[code] != self.requested:
            return
        self.last_ack = self.clock()
        if self.requested == "off":
            self.next_send = float("inf")
        if self.confirmed != self.requested:
            self.confirmed = self.requested
            self.changed()

    def poll(self):
        if self.last_ack is not None and self.clock() - self.last_ack > 1:
            self.last_ack = None
            if self.confirmed != "off":
                self.confirmed = "off"
                self.changed()

    def due(self):
        return self.clock() >= self.next_send

    def packet(self):
        self.seq = (self.seq + 1) % 32768
        self.next_send = self.clock() + 0.25
        return self.seq, SIDES.index(self.requested)

    def unavailable(self):
        self.clear()
        self.next_send = float("inf")
