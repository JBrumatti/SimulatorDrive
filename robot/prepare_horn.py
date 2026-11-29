"""Convert the user's local MP3 into a Thymio-compatible P0.wav (requires FFmpeg)."""
import subprocess
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "backend/app/robot/music/HINO DO BOTAFOGO-RJ.mp3"
OUTPUT = ROOT / "robot/sdcard/P0.wav"


def main():
    if not SOURCE.is_file():
        raise SystemExit(f"MP3 não encontrado: {SOURCE}")
    pcm = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(SOURCE), "-vn",
        "-ac", "1", "-ar", "8000", "-acodec", "pcm_u8", "-f", "u8", "pipe:1",
    ], check=True, capture_output=True).stdout
    if not pcm:
        raise SystemExit("A conversão não produziu áudio.")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    temporary = OUTPUT.with_suffix(".wav.tmp")
    with wave.open(str(temporary), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(1)
        wav.setframerate(8000)
        wav.writeframes(pcm)
    temporary.replace(OUTPUT)
    print(f"Preparado {OUTPUT.relative_to(ROOT)}: mono, PCM unsigned 8 bits, 8000 Hz, {len(pcm)/8000:.2f} s.")


if __name__ == "__main__":
    main()
