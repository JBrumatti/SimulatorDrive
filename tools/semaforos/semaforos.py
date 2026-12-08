"""Modelo A4 do semáforo em papel e conjunto sintético para avaliar o detetor.

    python3 tools/semaforos/semaforos.py modelo  [saida.pdf]
    python3 tools/semaforos/semaforos.py conjunto [pasta] [--seed N]

O conjunto grava, por imagem, um ficheiro RGBA cru já reduzido ao tamanho de análise
da Camera (320 px no lado maior) e um manifest.json com o rótulo esperado.
"""
import io
import json
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

LIT = {"red": (220, 30, 40), "yellow": (255, 200, 0), "green": (0, 170, 80)}
DIM = {"red": (75, 22, 24), "yellow": (80, 66, 10), "green": (12, 58, 32)}
ORDER = ["red", "yellow", "green"]
LABEL = {"red": "VERMELHO", "yellow": "AMARELO", "green": "VERDE"}
HOUSING = (15, 15, 15)
UNLIT = (60, 60, 60)
FRAME = (640, 480)
ANALYSIS_SIDE = int(__import__("os").environ.get("ANALYSIS_SIDE", 320))


def draw_light(lit, unit, style="modelo", lit_lamps=None, horizontal=False, margin=0.9):
    """Desenha o semáforo sobre papel branco. `unit` é o diâmetro da lâmpada em px."""
    lit_lamps = [lit] if lit_lamps is None else lit_lamps
    spacing = {"modelo": 1.25, "icone": 1.3, "arredondado": 1.4}[style]
    pad = {"modelo": 0.2, "icone": 0.25, "arredondado": 0.3}[style]
    margin = int(unit * margin)
    long_side = int(unit * (2 * spacing + 1 + 2 * pad))
    short_side = int(unit * (1 + 2 * pad))
    w, h = (long_side, short_side) if horizontal else (short_side, long_side)
    paper = Image.new("RGB", (w + 2 * margin, h + 2 * margin), (250, 250, 247))
    draw = ImageDraw.Draw(paper)
    radius = 0 if style == "modelo" else int(unit * (0.25 if style == "icone" else 0.5))
    draw.rounded_rectangle((margin, margin, margin + w, margin + h), radius=radius, fill=HOUSING)
    for index, color in enumerate(ORDER):
        offset = unit * (pad + 0.5 + index * spacing)
        cx = margin + (offset if horizontal else short_side / 2)
        cy = margin + (short_side / 2 if horizontal else offset)
        fill = LIT[color] if color in lit_lamps else (DIM[color] if style == "icone" else UNLIT)
        draw.ellipse((cx - unit / 2, cy - unit / 2, cx + unit / 2, cy + unit / 2), fill=fill)
    return paper


def modelo(path):
    Image.init()  # regista o codificador JPEG usado pelo PDF
    dpi = 150
    mm = dpi / 25.4
    pages = []
    for color in ORDER:
        page = Image.new("RGB", (round(210 * mm), round(297 * mm)), "white")
        light = draw_light(color, unit=round(55 * mm), margin=0)
        page.paste(light, ((page.width - light.width) // 2, round(30 * mm)))
        draw = ImageDraw.Draw(page)
        try:
            font = ImageFont.truetype("DejaVuSans-Bold.ttf", round(7 * mm))
        except OSError:
            font = ImageFont.load_default()
        text = f"SmartDrive · semáforo {LABEL[color].lower()}"
        box = draw.textbbox((0, 0), text, font=font)
        draw.text(((page.width - box[2]) / 2, page.height - round(22 * mm)), text, fill=(150, 150, 150), font=font)
        pages.append(page)
    pages[0].save(path, save_all=True, append_images=pages[1:], resolution=dpi)
    print(f"Modelo gravado em {path}")


def background(rng):
    w, h = FRAME
    top = tuple(rng.randint(90, 200) for _ in range(3))
    bottom = tuple(rng.randint(40, 150) for _ in range(3))
    image = Image.new("RGB", FRAME)
    draw = ImageDraw.Draw(image)
    for y in range(h):
        t = y / h
        draw.line((0, y, w, y), fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bottom)))
    for _ in range(rng.randint(3, 8)):
        x, y = rng.randint(-50, w), rng.randint(-50, h)
        sw, sh = rng.randint(20, 200), rng.randint(20, 200)
        fill = tuple(rng.randint(20, 230) for _ in range(3))
        draw.rectangle((x, y, x + sw, y + sh), fill=fill)
    return image


def place(frame, item, rng, size_ratio, max_angle=10):
    """Coloca `item` no fotograma com escala, rotação e achatamento lateral."""
    target = size_ratio * min(FRAME) / 0.75  # o papel tem margem à volta da caixa
    scale = target / max(item.size)
    squash = rng.uniform(0.8, 1.0)
    item = item.resize((max(4, round(item.width * scale * squash)), max(4, round(item.height * scale))), Image.LANCZOS)
    mask = Image.new("L", item.size, 255)
    angle = rng.uniform(-max_angle, max_angle)
    item = item.rotate(angle, expand=True, resample=Image.BICUBIC)
    mask = mask.rotate(angle, expand=True, resample=Image.BICUBIC)
    x = rng.randint(0, max(0, FRAME[0] - item.width))
    y = rng.randint(0, max(0, FRAME[1] - item.height))
    frame.paste(item, (x, y), mask)
    return (x, y, item.width, item.height)


def light_effects(frame, rng, region):
    x, y, w, h = region
    if rng.random() < 0.3:  # sombra parcial sobre o papel
        shade = Image.new("L", frame.size, 255)
        ImageDraw.Draw(shade).rectangle((x + rng.randint(0, w), y - 5, x + w + 5, y + h + 5), fill=rng.randint(150, 210))
        frame = Image.composite(frame, Image.new("RGB", frame.size, 0), shade.filter(ImageFilter.GaussianBlur(6)))
    if rng.random() < 0.25:  # reflexo de papel brilhante
        glare = Image.new("L", frame.size, 0)
        gx, gy = x + rng.randint(0, w), y + rng.randint(0, h)
        r = max(3, min(w, h) // rng.randint(4, 8))
        ImageDraw.Draw(glare).ellipse((gx - r, gy - r, gx + r, gy + r), fill=rng.randint(80, 160))
        frame = Image.composite(Image.new("RGB", frame.size, (255, 255, 255)), frame, glare.filter(ImageFilter.GaussianBlur(r / 2)))
    return frame


def finish(frame, rng):
    brightness = rng.uniform(0.4, 1.3)
    tint = rng.choice([(1.0, 1.0, 1.0), (1.1, 0.95, 0.72), (0.88, 0.97, 1.12), (1.05, 1.0, 0.85)])
    gray = frame.convert("L").convert("RGB")
    frame = Image.blend(frame, gray, rng.uniform(0, 0.3))  # impressão pouco saturada
    channels = [c.point(lambda v, k=k: min(255, int(v * k * brightness))) for c, k in zip(frame.split(), tint)]
    frame = Image.merge("RGB", channels)
    blur = rng.uniform(0, 1.5)
    if blur > 0.3:
        frame = frame.filter(ImageFilter.GaussianBlur(blur))
    sigma = rng.uniform(0, 6)
    if sigma > 1:
        noise = Image.effect_noise(frame.size, sigma * 4).convert("RGB")
        frame = Image.blend(frame, Image.eval(noise, lambda v: v), 0.06)
    buffer = io.BytesIO()
    frame.save(buffer, "JPEG", quality=rng.randint(50, 90))
    return Image.open(io.BytesIO(buffer.getvalue())).convert("RGB")


def stop_sign(unit):
    size = int(unit * 2.4)
    image = Image.new("RGB", (size, int(size * 1.8)), (120, 120, 120))
    draw = ImageDraw.Draw(image)
    draw.rectangle((size * 0.45, size * 0.5, size * 0.55, image.height), fill=(90, 90, 90))
    points = [(size / 2 + size / 2 * math.cos(math.pi / 8 + k * math.pi / 4),
               size / 2 + size / 2 * math.sin(math.pi / 8 + k * math.pi / 4)) for k in range(8)]
    draw.polygon(points, fill=(255, 255, 255))
    inner = [(size / 2 + (p[0] - size / 2) * 0.9, size / 2 + (p[1] - size / 2) * 0.9) for p in points]
    draw.polygon(inner, fill=(200, 20, 30))
    draw.text((size * 0.25, size * 0.42), "STOP", fill="white")
    return image


def blob(rng, color, dark_background):
    unit = rng.randint(40, 120)
    base = (20, 20, 20) if dark_background else (230, 230, 230)
    image = Image.new("RGB", (unit * 3, unit * 3), base)
    draw = ImageDraw.Draw(image)
    if rng.random() < 0.5:
        draw.ellipse((unit, unit, unit * 2, unit * 2), fill=LIT[color])
    else:
        draw.rectangle((unit * 0.8, unit, unit * 2.2, unit * 2), fill=LIT[color])
    return image


def conjunto(folder, seed):
    rng = random.Random(seed)
    folder.mkdir(parents=True, exist_ok=True)
    manifest = []

    def save(frame, name, expected, kind, size=None):
        frame = frame.resize((ANALYSIS_SIDE, round(ANALYSIS_SIDE * FRAME[1] / FRAME[0])), Image.BILINEAR)
        rgba = frame.convert("RGBA")
        (folder / f"{name}.rgba").write_bytes(rgba.tobytes())
        if len(manifest) % 25 == 0:
            frame.save(folder / f"{name}.jpg", quality=90)
        manifest.append({"name": name, "width": rgba.width, "height": rgba.height, "expected": expected, "kind": kind, "size": size})

    styles = ["modelo", "modelo", "icone", "arredondado"]
    for color in ORDER:
        for index in range(60):
            style = styles[index % len(styles)]
            horizontal = index % 5 == 4
            frame = background(rng)
            item = draw_light(color, 100, style, horizontal=horizontal)
            size = rng.uniform(0.08, 0.6)
            region = place(frame, item, rng, size)
            frame = finish(light_effects(frame, rng, region), rng)
            save(frame, f"{color}-{index:02d}", color, f"{style}{'-horizontal' if horizontal else ''}", round(size, 3))

    controls = []
    for index in range(12):
        controls.append(("stop", lambda: stop_sign(100)))
    for color in ORDER:
        for dark in (False, True):
            for _ in range(4):
                controls.append((f"objeto-{color}-{'escuro' if dark else 'claro'}", lambda c=color, d=dark: blob(rng, c, d)))
    for _ in range(6):
        controls.append(("apagado", lambda: draw_light(None, 100, lit_lamps=[])))
    for _ in range(6):
        controls.append(("duas-acesas", lambda: draw_light(None, 100, lit_lamps=rng.sample(ORDER, 2))))
    for _ in range(6):
        controls.append(("incoerente", lambda: incoherent(rng)))
    for _ in range(6):
        controls.append(("vazio", None))
    for index, (kind, make) in enumerate(controls):
        frame = background(rng)
        if make:
            region = place(frame, make(), rng, rng.uniform(0.12, 0.6))
            frame = light_effects(frame, rng, region)
        save(finish(frame, rng), f"controlo-{index:02d}", None, kind)

    (folder / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"{len(manifest)} imagens em {folder}")


def incoherent(rng):
    """Cor acesa na posição errada (ex.: verde em cima)."""
    light = draw_light(None, 100, lit_lamps=[])
    unit = 100
    margin = int(unit * 0.9)
    wrong = rng.choice([("green", 0), ("red", 2), ("green", 1), ("red", 1), ("yellow", 0), ("yellow", 2)])
    cy = margin + unit * (0.2 + 0.5 + wrong[1] * 1.25)
    cx = margin + unit * 0.7
    ImageDraw.Draw(light).ellipse((cx - unit / 2, cy - unit / 2, cx + unit / 2, cy + unit / 2), fill=LIT[wrong[0]])
    return light


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "modelo":
        modelo(Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).with_name("semaforo-a4.pdf"))
    elif command == "conjunto":
        seed = int(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else 17
        args = [a for a in sys.argv[2:] if not a.startswith("--") and not a.isdigit()]
        conjunto(Path(args[0]) if args else Path("conjunto-semaforos"), seed)
    else:
        print(__doc__)
        sys.exit(2)
