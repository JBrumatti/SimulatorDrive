"""EfficientDet-Lite0 INT8 com avisos de STOP/semáforo a 40%, sem backend.

Preparar e correr automaticamente a partir da raiz do projeto:
    python3 camera.py

Documentação: https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector/python
"""

import argparse
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

MODEL_URL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite"
DEFAULT_MODEL = Path(__file__).resolve().parent / ".cache-efficientdet" / "efficientdet_lite0.tflite"
WINDOW_NAME = "EfficientDet-Lite0 INT8 | Q / Esc: sair"


def arguments():
    parser = argparse.ArgumentParser(description="Câmara com EfficientDet padrão: STOP e semáforos a partir de 40%.")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--camera", type=int, default=0, help="Índice da webcam (por defeito: 0).")
    source.add_argument("--image", type=Path, help="Fotografia a analisar em vez da webcam.")
    parser.add_argument("--threshold", type=float, help="Pontuação mínima para deteção (por defeito: 0.4).")
    parser.add_argument("--raw", action="store_true", help="Mostrar todas as classes do modelo, sem confirmação temporal.")
    parser.add_argument("--only-traffic", action="store_true", help="Limitar o modelo a STOP/semáforos (já é o modo predefinido).")
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL, help="Caminho do modelo; descarregado se não existir.")
    args = parser.parse_args()
    if args.threshold is not None and not 0 <= args.threshold <= 1:
        parser.error("--threshold tem de estar entre 0 e 1.")
    if args.camera < 0:
        parser.error("--camera tem de ser zero ou positivo.")
    if args.image is not None and not args.image.is_file():
        parser.error(f"Fotografia não encontrada: {args.image}")
    return args


def prepare_model(path):
    if path.is_file():
        with path.open("rb") as model:
            if model.read(8)[4:8] != b"TFL3":
                raise RuntimeError(f"O ficheiro não é um modelo TFLite válido: {path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    print("A descarregar EfficientDet-Lite0 INT8 (apenas na primeira execução)...", flush=True)
    try:
        with urlopen(MODEL_URL, timeout=60) as response, tempfile.NamedTemporaryFile(
            dir=path.parent, suffix=".download", delete=False
        ) as target:
            temporary = Path(target.name)
            shutil.copyfileobj(response, target)
        with temporary.open("rb") as model:
            if model.read(8)[4:8] != b"TFL3":
                raise RuntimeError("O download não devolveu um modelo TFLite válido.")
        temporary.replace(path)
        print(f"Modelo guardado em {path}", flush=True)
    except (URLError, TimeoutError) as error:
        raise RuntimeError(f"Não foi possível descarregar o modelo. Confirma a ligação à Internet: {error}") from error
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def annotate(cv2, frame, result):
    labels = []
    height, width = frame.shape[:2]
    for detection in result.detections:
        if not detection.categories:
            continue
        category = max(detection.categories, key=lambda item: item.score)
        label = f"{category.category_name or category.display_name or 'object'} {category.score:.0%}"
        labels.append(label)
        box = detection.bounding_box
        x = max(0, min(width - 1, box.origin_x))
        y = max(0, min(height - 1, box.origin_y))
        right = max(x, min(width - 1, box.origin_x + box.width))
        bottom = max(y, min(height - 1, box.origin_y + box.height))
        cv2.rectangle(frame, (x, y), (right, bottom), (60, 240, 80), 2)
        text_y = max(22, y - 7)
        cv2.putText(frame, label, (x, text_y), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(frame, label, (x, text_y), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (60, 240, 80), 1, cv2.LINE_AA)
    return labels


def main():
    args = arguments()
    try:
        import cv2
        import mediapipe as mp
        from mediapipe.tasks import python
        from mediapipe.tasks.python import vision
    except (ImportError, OSError) as error:
        raise RuntimeError(
            "Faltam dependências da demonstração. Usa o ambiente .venv-efficientdet e instala "
            "requirements-efficientdet.txt (ver docs/demo-efficientdet.md)."
        ) from error

    if sys.platform.startswith("linux") and not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        raise RuntimeError("Abre este programa num terminal do ambiente gráfico para mostrar a janela da câmara.")
    if any(line.strip().startswith("GUI:") and line.split(":", 1)[1].strip() == "NONE"
           for line in cv2.getBuildInformation().splitlines()):
        raise RuntimeError("Este OpenCV não abre janelas. Usa o ambiente separado com requirements-efficientdet.txt.")

    prepare_model(args.model)
    recognizer = None
    state = None
    if not args.raw:
        from camera_vision import TrafficRecognizer, TrafficState, draw_warnings
        recognizer = TrafficRecognizer(
            stop_threshold=args.threshold if args.threshold is not None else 0.4,
            light_threshold=args.threshold if args.threshold is not None else 0.4,
        )
        state = TrafficState()
    threshold = args.threshold if args.threshold is not None else 0.4
    options = vision.ObjectDetectorOptions(
        base_options=python.BaseOptions(model_asset_path=str(args.model), delegate=python.BaseOptions.Delegate.CPU),
        running_mode=vision.RunningMode.IMAGE if args.image else vision.RunningMode.VIDEO,
        score_threshold=threshold,
        max_results=10,
        category_allowlist=["stop sign", "traffic light"] if recognizer or args.only_traffic else None,
    )
    capture = None
    try:
        with vision.ObjectDetector.create_from_options(options) as detector:
            cv2.namedWindow(WINDOW_NAME, cv2.WINDOW_NORMAL)
            cv2.resizeWindow(WINDOW_NAME, 1100, 720)
            if args.image:
                frame = cv2.imread(str(args.image))
                if frame is None:
                    raise RuntimeError(f"Não foi possível abrir a fotografia: {args.image}")
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
                result = detector.detect(image)
                if recognizer:
                    state = recognizer.process(frame, result, still_image=True)
                print("Deteções:", "; ".join(annotate(cv2, frame, result)) or "nenhuma", flush=True)
                if recognizer:
                    draw_warnings(frame, state)
                    print("Avisos:", "; ".join(state.labels()) or "nenhum", flush=True)
                cv2.imshow(WINDOW_NAME, frame)
                while cv2.getWindowProperty(WINDOW_NAME, cv2.WND_PROP_VISIBLE) >= 1:
                    if cv2.waitKey(50) & 0xFF in (ord("q"), ord("Q"), 27):
                        break
                return

            capture = cv2.VideoCapture(args.camera)
            if not capture.isOpened():
                raise RuntimeError(f"Não foi possível abrir a webcam {args.camera}. Experimenta --camera 1 e fecha outras apps que a usem.")
            capture.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            capture.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            started = time.monotonic()
            previous_timestamp = -1
            last_log = float("-inf")
            last_analysis = float("-inf")
            last_state = None
            result = None
            elapsed_ms = 0
            mode = "todas as classes do modelo" if args.raw else "EfficientDet: STOP e semaforos (40% por defeito)"
            print(f"Câmara aberta: {mode}. Q / Esc para sair.", flush=True)
            while True:
                ok, frame = capture.read()
                if not ok:
                    raise RuntimeError("A webcam deixou de fornecer imagem.")
                now = time.monotonic()
                if args.raw or now - last_analysis >= 0.2:
                    last_analysis = now
                    timestamp = max(previous_timestamp + 1, int((now - started) * 1000))
                    previous_timestamp = timestamp
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
                    before = time.monotonic()
                    result = detector.detect_for_video(image, timestamp)
                    if recognizer:
                        state = recognizer.process(frame, result)
                    elapsed_ms = (time.monotonic() - before) * 1000
                labels = annotate(cv2, frame, result) if result is not None else []
                if recognizer:
                    draw_warnings(frame, state)
                title = "EfficientDet todas as classes" if args.raw else "EfficientDet STOP / semaforos"
                cv2.putText(frame, f"{title} | {elapsed_ms:.0f} ms | Q: sair", (12, 28),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 2, cv2.LINE_AA)
                cv2.imshow(WINDOW_NAME, frame)
                if recognizer and state.key() != last_state:
                    print("Camera:", "; ".join(state.labels()) or "nenhum aviso confirmado",
                          "| modelo:", "; ".join(labels) or "nenhuma deteção", flush=True)
                    last_state = state.key()
                elif args.raw and time.monotonic() - last_log >= 1:
                    print("Deteções:", "; ".join(labels) or "nenhuma", flush=True)
                    last_log = time.monotonic()
                if cv2.waitKey(1) & 0xFF in (ord("q"), ord("Q"), 27):
                    break
                if cv2.getWindowProperty(WINDOW_NAME, cv2.WND_PROP_VISIBLE) < 1:
                    break
    finally:
        if capture is not None:
            capture.release()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as error:
        print(f"Erro: {error}", file=sys.stderr)
        raise SystemExit(1)
