from dataclasses import dataclass


def is_in_approach_window(box: dict[str, float]) -> bool:
    # Keep this window aligned with the Camera's selection of the relevant signal.
    x = box["x"] + box["width"] / 2
    y = box["y"] + box["height"] / 2
    return 0.25 <= x <= 0.75 and y <= 0.75


@dataclass(frozen=True)
class TrackedTrafficLight:
    capture_id: str
    track_id: int
    box: dict[str, float]

    def matches(self, other: "TrackedTrafficLight") -> bool:
        if self.capture_id == other.capture_id and self.track_id == other.track_id:
            return True
        a, b = self.box, other.box
        width = min(a["x"] + a["width"], b["x"] + b["width"]) - max(a["x"], b["x"])
        height = min(a["y"] + a["height"], b["y"] + b["height"]) - max(a["y"], b["y"])
        if width <= 0 or height <= 0:
            return False
        intersection = width * height
        union = a["width"] * a["height"] + b["width"] * b["height"] - intersection
        return intersection >= 0.65 * union
