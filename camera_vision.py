"""Confirmação das classes padrão do EfficientDet, sem regras de cor/país."""

from dataclasses import dataclass
import math

import cv2


class StableValue:
    def __init__(self):
        self.value = self.candidate = False
        self.frames = 0

    def update(self, value):
        self.frames = self.frames + 1 if value == self.candidate else 1
        self.candidate = value
        if self.frames >= 2:
            self.value = value
        return self.value


@dataclass(frozen=True)
class TrafficState:
    stop: bool = False
    stop_score: float = 0
    light: bool = False
    light_score: float = 0

    def key(self):
        return self.stop, self.light

    def labels(self):
        labels = []
        if self.stop:
            labels.append(f"STOP ({self.stop_score:.0%})")
        if self.light:
            labels.append(f"Semaforo detetado ({self.light_score:.0%})")
        return labels


class TrafficRecognizer:
    def __init__(self, stop_threshold=0.4, light_threshold=0.4):
        self.stop_threshold = stop_threshold
        self.light_threshold = light_threshold
        self.stop = StableValue()
        self.light = StableValue()
        self.stop_score = self.light_score = 0

    def process(self, frame, result, still_image=False):
        stop_score = light_score = 0
        stop_found = light_found = False
        for detection in result.detections:
            for category in detection.categories:
                if not math.isfinite(category.score) or not 0 <= category.score <= 1:
                    continue
                if category.category_name == "stop sign" and category.score >= self.stop_threshold:
                    stop_found = True
                    stop_score = max(stop_score, category.score)
                if category.category_name == "traffic light" and category.score >= self.light_threshold:
                    light_found = True
                    light_score = max(light_score, category.score)
        if still_image:
            return TrafficState(stop_found, stop_score, light_found, light_score)
        stop_active = self.stop.update(stop_found)
        light_active = self.light.update(light_found)
        if stop_found:
            self.stop_score = stop_score
        if light_found:
            self.light_score = light_score
        if not stop_active:
            self.stop_score = 0
        if not light_active:
            self.light_score = 0
        return TrafficState(stop_active, self.stop_score, light_active, self.light_score)


def draw_warnings(frame, state):
    cards = []
    if state.stop:
        cards.append(("Sinal STOP detetado", (35, 30, 185)))
    if state.light:
        cards.append(("Semaforo detetado", (90, 60, 35)))
    height, width = frame.shape[:2]
    for index, (label, background) in enumerate(cards):
        top = 45 + index * 47
        if top + 40 > height:
            break
        cv2.rectangle(frame, (8, top), (min(width - 1, 335), top + 40), background, -1)
        cv2.putText(frame, label, (17, top + 26), cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                    (255, 255, 255), 2, cv2.LINE_AA)
