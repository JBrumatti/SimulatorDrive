"""Converter comandos normalizados em alvos para as duas rodas."""


def wheel_targets(throttle: float, steering: float) -> tuple[float, float]:
    left = throttle + steering
    right = throttle - steering
    scale = max(1, abs(left), abs(right))
    return left / scale, right / scale
