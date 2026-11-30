"""Abre a webcam com as classes STOP/semáforo do EfficientDet: python3 camera.py.

Na primeira execução prepara automaticamente o ambiente e as dependências.
"""

import hashlib
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENVIRONMENT = ROOT / ".venv-efficientdet"
ENV_PYTHON = ENVIRONMENT / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
REQUIREMENTS = ROOT / "requirements-efficientdet.txt"
DEMO = ROOT / "efficientdet_demo.py"


def main():
    arguments = sys.argv[1:]
    if "--help" in arguments or "-h" in arguments:
        return subprocess.call([sys.executable, str(DEMO), *arguments])

    if not ENV_PYTHON.is_file():
        if not (3, 10) <= sys.version_info[:2] <= (3, 12):
            raise RuntimeError("Usa Python 3.10 a 3.12. Por exemplo: python3.12 camera.py")
        print("A preparar a câmara pela primeira vez…", flush=True)
        subprocess.run([sys.executable, "-m", "venv", str(ENVIRONMENT)], check=True)

    fingerprint = hashlib.sha256(REQUIREMENTS.read_bytes()).hexdigest()
    marker = ENVIRONMENT / ".camera-requirements"
    prepared = marker.is_file() and marker.read_text().strip() == fingerprint
    if prepared:
        # Recover if a package was removed after the initial preparation.
        prepared = subprocess.run(
            [str(ENV_PYTHON), "-c", "import cv2; import mediapipe"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).returncode == 0
    if not prepared:
        print("A instalar as dependências da câmara. A primeira execução pode demorar alguns minutos…", flush=True)
        subprocess.run([str(ENV_PYTHON), "-m", "pip", "install", "-r", str(REQUIREMENTS)], check=True)
        marker.write_text(fingerprint + "\n")

    os.execv(str(ENV_PYTHON), [str(ENV_PYTHON), str(DEMO), *arguments])


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(130)
    except subprocess.CalledProcessError as error:
        print("Não foi possível preparar a câmara. Vê o erro de instalação acima e volta a executar python3 camera.py.", file=sys.stderr)
        raise SystemExit(error.returncode)
    except (OSError, RuntimeError) as error:
        print(f"Erro: {error}", file=sys.stderr)
        raise SystemExit(1)
