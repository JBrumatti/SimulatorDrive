def is_in_approach_window(box: dict[str, float]) -> bool:
    # Keep this window aligned with the Camera's selection of the relevant signal.
    x = box["x"] + box["width"] / 2
    y = box["y"] + box["height"] / 2
    return 0.25 <= x <= 0.75 and y <= 0.75
