"""Treino e avaliação do detetor TFLite para semáforos impressos pequenos.

Usar Python 3.10 com Pillow, tensorflow-cpu==2.16.2 e tflite-support==0.4.4.
Cada comando grava os seus resultados na pasta indicada com --work.
"""

import argparse
import io
import json
import os
import random
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
os.environ.setdefault("TF_NUM_INTRAOP_THREADS", "5")
os.environ.setdefault("TF_NUM_INTEROP_THREADS", "2")

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from semaforos import LIT, ORDER, blob, draw_light, stop_sign

COLORS = (*ORDER, "ambiguous")
STYLES = ("modelo", "icone", "arredondado")
SIDE = 320
STRIDE = 4
SCALES = (1, 2, 4)
TRAIN_SIDE = 112
CLASSIFIER_SIDE = 24
CLASSIFIER_CONTEXT_LONG = 0.23
CLASSIFIER_CONTEXT_SHORT = 0.12
MAX_DETECTIONS = 12
ANCHOR_SIZES = ((30, 11), (11, 30), (47, 19), (19, 47))
TRAIN_SEEDS = (1027, 5303)
CALIBRATION_SEED = 8807
TEST_SEED = 93607


def background(width, height, rng):
    image = Image.new("RGB", (width, height))
    draw = ImageDraw.Draw(image)
    top = np.array([rng.randint(48, 232) for _ in range(3)])
    bottom = np.array([rng.randint(48, 232) for _ in range(3)])
    for y in range(height):
        weight = y / height
        draw.line((0, y, width, y), fill=tuple(np.round(top * (1 - weight) + bottom * weight).astype(int)))
    for _ in range(rng.randint(2, 10)):
        x, y = rng.randrange(width), rng.randrange(height)
        box = (x, y, x + rng.randint(8, width // 2), y + rng.randint(8, height // 2))
        fill = tuple(rng.randint(10, 248) for _ in range(3))
        rng.choice((draw.rectangle, draw.ellipse, draw.rounded_rectangle))(box, fill=fill)
    return image


def crossing_sign():
    image = Image.new("RGB", (100, 100), (4, 87, 161))
    draw = ImageDraw.Draw(image)
    draw.polygon(((50, 9), (91, 82), (9, 82)), fill="white")
    draw.ellipse((48, 32, 54, 38), fill="black")
    draw.line(((48, 40), (44, 58), (53, 65), (55, 74)), fill="black", width=5)
    draw.line(((45, 54), (39, 68), (34, 73)), fill="black", width=4)
    draw.line(((56, 49), (49, 46), (46, 40), (38, 48)), fill="black", width=3)
    for x in range(27, 74, 12):
        draw.line(((x, 78), (x + 4, 73)), fill="black", width=4)
    return image


def signal(kind, rng, difficult=False):
    horizontal = rng.random() < 0.25
    style = rng.choice(STYLES)
    margin = rng.uniform(0.13, 1.15)
    border = int(80 * margin)
    lamps = rng.sample(ORDER, 2) if kind == "double" else [] if kind in {"dark", "wrong"} else [kind]
    paper = draw_light(None, 80, style, lamps, horizontal, margin)
    width, height = paper.size
    bounds = (border, border, width - border, height - border)
    if kind == "wrong" or (difficult and kind == "double"):
        if kind == "double":
            color = rng.choice(lamps)
            position = ORDER.index(color)
            fade = rng.uniform(0.55, 0.85)
        else:
            position = rng.randrange(3)
            color = rng.choice([name for name in ORDER if name != ORDER[position]])
            fade = 1.0
        spacing = (max(width, height) - 2 * border - 80) / 2
        center = max(width, height) / 2 + (position - 1) * (spacing - 16)
        x, y = (center, height / 2) if horizontal else (width / 2, center)
        radius = 40 if kind == "double" else 38
        ink = tuple(round(channel * fade) for channel in LIT[color])
        ImageDraw.Draw(paper).ellipse((x - radius, y - radius, x + radius, y + radius), fill=ink)
    return paper, bounds


def place(frame, image, target, rng, bounds=None):
    mask = Image.new("L", image.size, 255)
    box_mask = Image.new("L", image.size) if bounds else None
    if box_mask:
        ImageDraw.Draw(box_mask).rectangle(bounds, fill=255)
    scale = target / (max(bounds[2] - bounds[0], bounds[3] - bounds[1]) if bounds else max(image.size))
    size = (max(4, round(image.width * scale * rng.uniform(0.80, 1.12))), max(4, round(image.height * scale)))
    angle = rng.uniform(-12, 12)

    def transform(item):
        return item.resize(size, Image.Resampling.BILINEAR).rotate(angle, Image.Resampling.BILINEAR, expand=True)

    patch = transform(image)
    box = transform(box_mask).point(lambda value: 255 if value >= 128 else 0).getbbox() if box_mask else None
    margin = min(frame.size) // 25
    x = rng.randint(-margin, max(-margin, frame.width - patch.width + margin))
    y = rng.randint(-margin, max(-margin, frame.height - patch.height + margin))
    frame.paste(patch, (x, y), transform(mask))
    if box is None:
        return None
    left, top, right, bottom = box
    return (max(0, top + y), max(0, left + x), min(frame.height, bottom + y), min(frame.width, right + x))


def photograph(frame, box, rng):
    if box and rng.random() < 0.4:
        top, left, bottom, right = box
        mask = Image.new("L", frame.size)
        draw = ImageDraw.Draw(mask)
        if rng.random() < 0.5:
            draw.rectangle((left - 3, top - 4, (left + right) / 2, bottom + 4), fill=rng.randint(35, 108))
            level = 0
        else:
            x, y = rng.uniform(left, right), rng.uniform(top, bottom)
            radius = max(1.0, min(right - left, bottom - top) / 3)
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=rng.randint(40, 100))
            level = 255
        frame = Image.composite(Image.new("RGB", frame.size, (level,) * 3), frame, mask.filter(ImageFilter.GaussianBlur(2)))
    tint = rng.choice(((1, 1, 1), (1.13, 1, 0.75), (0.8, 0.96, 1.19), (1.07, 1, 0.9)))
    exposure = rng.uniform(0.46, 1.31)
    frame = Image.blend(frame, frame.convert("L").convert("RGB"), rng.uniform(0, 0.27))
    channels = [channel.point(lambda value: min(255, int(value * gain * exposure))) for channel, gain in zip(frame.split(), tint)]
    frame = Image.merge("RGB", channels)
    if rng.random() < 0.55:
        frame = frame.filter(ImageFilter.GaussianBlur(rng.uniform(0.25, 1.05)))
    buffer = io.BytesIO()
    frame.save(buffer, "JPEG", quality=rng.randint(55, 95))
    return Image.open(buffer).convert("RGB")


def scene(width, height, target, kind, rng, difficult=False):
    frame = background(width, height, rng)
    if kind in (*ORDER, "dark", "double", "wrong"):
        paper, bounds = signal(kind, rng, difficult)
        box = place(frame, paper, target, rng, bounds)
        return photograph(frame, box, rng), box
    if kind != "empty":
        if kind == "stop":
            item = stop_sign(70)
        elif kind == "h7":
            item = crossing_sign()
        else:
            item = blob(rng, rng.choice(ORDER), rng.choice((True, False)))
        place(frame, item, target, rng)
    return photograph(frame, None, rng), None


def anchors(side):
    centers = (np.arange(side // STRIDE, dtype=np.float32) + 0.5) * STRIDE
    y, x = np.meshgrid(centers, centers, indexing="ij")
    points = np.broadcast_to(np.stack((y, x), axis=-1)[..., None, :], (*y.shape, len(ANCHOR_SIZES), 2))
    sizes = np.broadcast_to(np.array(ANCHOR_SIZES, dtype=np.float32), points.shape)
    return np.concatenate((points, sizes), axis=-1).reshape(-1, 4)


def targets(grid, box, kind):
    output = np.zeros((len(grid), 5), np.float32)
    if box is None:
        return output
    center, size = grid[:, :2], grid[:, 2:]
    start, end = np.array(box[:2]), np.array(box[2:])
    box_size = end - start
    overlap = np.maximum(0, np.minimum(center + size / 2, end) - np.maximum(center - size / 2, start)).prod(axis=-1)
    iou = overlap / (size.prod(axis=-1) + box_size.prod() - overlap)
    output[iou >= 0.28, 0] = -1
    hits = iou >= 0.48
    if iou.max() >= 0.25:
        hits[iou.argmax()] = True
    output[hits, 0] = COLORS.index(kind) + 1 if kind in ORDER else len(COLORS)
    output[hits, 1:3] = 10 * ((start + end) / 2 - center[hits]) / size[hits]
    output[hits, 3:5] = 5 * np.log(box_size / size[hits])
    return output


def training_examples(work, round_number, count):
    file = work / f"train-{round_number}-{count}.npz"
    if file.exists():
        with np.load(file) as samples:
            return samples["images"], samples["targets"]
    rng = random.Random(TRAIN_SEEDS[round_number - 1])
    grid = anchors(TRAIN_SIDE)
    images = np.empty((count, TRAIN_SIDE, TRAIN_SIDE, 3), np.uint8)
    labels = np.empty((count, len(grid), 5), np.float32)
    kinds = [*ORDER, *ORDER, *ORDER, "empty", "stop", "h7", "object", "dark", "double", "wrong"]
    if round_number == 2:
        kinds += ["object", "object", "dark", "double", "wrong", "wrong", *ORDER]
    for index in range(count):
        kind = rng.choice(kinds)
        target = rng.uniform(17, 38) if round_number == 2 and rng.random() < 0.6 else rng.uniform(19, 67)
        padding = rng.randrange(3, 25) * 2 if round_number == 2 and rng.random() < 0.45 else 0
        padding_x = padding if index % 2 else 0
        padding_y = padding - padding_x
        image, box = scene(TRAIN_SIDE - padding_x, TRAIN_SIDE - padding_y, target, kind, rng)
        if padding:
            canvas = Image.new("RGB", (TRAIN_SIDE, TRAIN_SIDE))
            canvas.paste(image, (padding_x // 2, padding_y // 2))
            image = canvas
            offset = (padding_y // 2, padding_x // 2) * 2
            box = tuple(edge + margin for edge, margin in zip(box, offset)) if box else None
        images[index] = image
        labels[index] = targets(grid, box, kind)
    np.savez_compressed(file, images=images, targets=labels)
    return images, labels


def detector(tf):
    layers = tf.keras.layers
    image = layers.Input((None, None, 3))
    features = layers.Rescaling(1 / 255)(image)
    for layer in (
        layers.Conv2D(12, 5, strides=2, padding="same", use_bias=False),
        layers.Conv2D(20, 3, strides=2, padding="same", use_bias=False),
        layers.SeparableConv2D(28, 5, padding="same", use_bias=False),
        layers.SeparableConv2D(36, 5, padding="same", use_bias=False),
        layers.SeparableConv2D(40, 5, padding="same", use_bias=False),
    ):
        features = layers.ReLU(max_value=6)(layers.BatchNormalization()(layer(features)))
    classes = layers.Conv2D(len(ANCHOR_SIZES) * (len(COLORS) + 1), 1)(features)
    boxes = layers.Conv2D(len(ANCHOR_SIZES) * 4, 1)(features)
    classes = layers.Reshape((-1, len(COLORS) + 1))(classes)
    boxes = layers.Reshape((-1, 4))(boxes)
    return tf.keras.Model(image, layers.Concatenate()((classes, boxes)))


def color_classifier(tf):
    layers = tf.keras.layers
    image = layers.Input((CLASSIFIER_SIDE, CLASSIFIER_SIDE, 3))
    features = layers.Rescaling(1 / 255)(image)
    for filters in (16, 24, 32):
        features = layers.Conv2D(filters, 3, padding="same", activation="relu")(features)
        features = layers.MaxPooling2D()(features)
    features = layers.Dense(48, activation="relu")(layers.Flatten()(features))
    return tf.keras.Model(image, layers.Dense(len(COLORS) + 1)(features))


def color_crop(image, bounds, context):
    left, top, right, bottom = bounds
    width, height = right - left, bottom - top
    dx = width * (CLASSIFIER_CONTEXT_LONG if width >= height else CLASSIFIER_CONTEXT_SHORT) if context else 0
    dy = height * (CLASSIFIER_CONTEXT_LONG if height > width else CLASSIFIER_CONTEXT_SHORT) if context else 0
    return image.transform((CLASSIFIER_SIDE, CLASSIFIER_SIDE), Image.Transform.EXTENT,
                           (left - dx, top - dy, right + dx, bottom + dy), Image.Resampling.BILINEAR)


def color_examples(work, count, context, difficult=False):
    prefix = "train-cor-duplas" if difficult else "train-cor-margem" if context else "train-cor"
    file = work / f"{prefix}-{count}.npz"
    if file.exists():
        with np.load(file) as samples:
            return samples["images"], samples["targets"]
    rng = random.Random(36197 if difficult else 16951)
    images = np.empty((count, CLASSIFIER_SIDE, CLASSIFIER_SIDE, 3), np.uint8)
    labels = np.empty(count, np.int32)
    kinds = [*ORDER, *ORDER, *ORDER, "dark", "double", "wrong", "stop", "h7", "object", "empty"]
    if difficult:
        kinds += ["double"] * 8 + ["green", "green", "wrong", "dark"]
    for index in range(count):
        kind = rng.choice(kinds)
        extent = rng.uniform(14, 88)
        image, box = scene(TRAIN_SIDE, TRAIN_SIDE, extent, kind, rng, difficult)
        if box:
            top, left, bottom, right = box
            width, height = right - left, bottom - top
            label = COLORS.index(kind) + 1 if kind in ORDER else len(COLORS)
            if index % 8 == 0:
                # The first network can mistake part of a sign for the whole signal.
                left += width * rng.choice((-0.45, 0.45))
                top += height * rng.choice((-0.45, 0.45))
                right = left + width
                bottom = top + height
                label = 0
            else:
                left += width * rng.uniform(-0.15, 0.15)
                right += width * rng.uniform(-0.13, 0.13)
                top += height * rng.uniform(-0.14, 0.14)
                bottom += height * rng.uniform(-0.14, 0.14)
        else:
            width = extent * rng.choice((0.4, 1.0))
            height = extent * extent * 0.4 / width
            left = rng.uniform(0, TRAIN_SIDE - width)
            top = rng.uniform(0, TRAIN_SIDE - height)
            right, bottom = left + width, top + height
            label = 0
        images[index] = color_crop(image, (left, top, right, bottom), context)
        labels[index] = label
    np.savez_compressed(file, images=images, targets=labels)
    return images, labels


def mined_color_examples(tf, model_path, work, count):
    file = work / f"train-cor-candidatas-margem-{count}.npz"
    if file.exists():
        with np.load(file) as samples:
            return samples["images"], samples["targets"]
    interpreter = tf.lite.Interpreter(model_path=str(model_path), num_threads=2)
    interpreter.allocate_tensors()
    model_input = interpreter.get_input_details()[0]["index"]
    model_boxes, _, model_scores, model_count = (tensor["index"] for tensor in interpreter.get_output_details())
    rng = random.Random(58043)
    images, labels = [], []
    kinds = ["green", "green", "red", "yellow", "wrong", "wrong", "double", "dark", "h7", "stop", "object", "empty"]

    def area(box):
        top, left, bottom, right = box
        return max(0, bottom - top) * max(0, right - left)

    for index in range(count):
        kind = rng.choice(kinds)
        width, height = (320, 240) if index % 2 else (240, 320)
        target = rng.uniform(0.11, 0.63) * min(width, height)
        image, truth = scene(width, height, target, kind, rng)
        x, y = (SIDE - width) // 2, (SIDE - height) // 2
        canvas = Image.new("RGB", (SIDE, SIDE))
        canvas.paste(image, (x, y))
        if truth:
            truth = np.asarray(truth) + (y, x, y, x)
        interpreter.set_tensor(model_input, np.asarray(canvas, np.uint8)[None])
        interpreter.invoke()
        boxes = interpreter.get_tensor(model_boxes)[0] * SIDE
        count_found = int(interpreter.get_tensor(model_count)[0])
        scores = interpreter.get_tensor(model_scores)[0]
        for box, score in zip(boxes[:count_found], scores):
            if score < 0.3 or area(box) < 30:
                continue
            label = 0
            if truth is not None:
                intersection = area((*np.maximum(box[:2], truth[:2]), *np.minimum(box[2:], truth[2:])))
                overlap = intersection / (area(box) + area(truth) - intersection)
                if overlap >= 0.47 and kind in ORDER:
                    label = COLORS.index(kind) + 1
                elif overlap >= 0.35 and kind not in ORDER:
                    label = len(COLORS)
            top, left, bottom, right = box
            crop = color_crop(canvas, (left, top, right, bottom), context=True)
            images.append(np.asarray(crop))
            labels.append(label)
    images, labels = np.asarray(images, np.uint8), np.asarray(labels, np.int32)
    np.savez_compressed(file, images=images, targets=labels)
    return images, labels


def train_color(args):
    import tensorflow as tf

    tf.keras.utils.set_random_seed(16951)
    network = color_classifier(tf)
    if args.two_lamps:
        network.load_weights(args.work / "cores-afinadas.weights.h5")
    network.compile(optimizer=tf.keras.optimizers.AdamW(learning_rate=0.00055 if args.two_lamps else 0.002),
                    loss=tf.keras.losses.SparseCategoricalCrossentropy(from_logits=True), metrics=["accuracy"])
    if args.two_lamps:
        base_images, base_labels = color_examples(args.work, 12288, context=True)
        extra_images, extra_labels = color_examples(args.work, args.count, context=True, difficult=True)
        images = np.concatenate((base_images[::3], extra_images))
        labels = np.concatenate((base_labels[::3], extra_labels))
    elif args.mine:
        base_images, base_labels = color_examples(args.work, 12288, context=True)
        mined_images, mined_labels = mined_color_examples(tf, args.mine, args.work, args.count)
        print("Candidatas difíceis por classe:", np.bincount(mined_labels).tolist(), flush=True)
        images = np.concatenate((base_images, mined_images))
        labels = np.concatenate((base_labels, mined_labels))
    else:
        images, labels = color_examples(args.work, args.count, context=False)
    rng = np.random.default_rng(16951)
    for epoch in range(args.epochs):
        batches = rng.permutation(len(images))
        network.reset_metrics()
        for start in range(0, len(batches), args.batch):
            batch = batches[start:start + args.batch]
            loss, accuracy = network.train_on_batch(images[batch], labels[batch])
        print(f"Classificador, época {epoch + 1}/{args.epochs}, perda {loss:.3f}, acerto {accuracy:.1%}", flush=True)
    name = "cores-controlos" if args.two_lamps else "cores-afinadas" if args.mine else "cores"
    network.save_weights(args.work / f"{name}.weights.h5")


def train(args):
    import tensorflow as tf

    seed = TRAIN_SEEDS[args.round - 1]
    tf.keras.utils.set_random_seed(seed)
    network = detector(tf)
    if args.round > 1:
        network.load_weights(args.work / f"runde-{args.round - 1}.weights.h5")

    def loss(expected, predicted):
        class_ids = tf.cast(expected[..., 0], tf.int32)
        positive = class_ids > 0
        valid = class_ids >= 0
        logits = predicted[..., :len(COLORS) + 1]
        ce = tf.nn.sparse_softmax_cross_entropy_with_logits(labels=tf.maximum(0, class_ids), logits=logits)
        focal = ce * tf.square(1 - tf.exp(-ce))
        classification = tf.reduce_sum(tf.where(valid, focal, 0.0))
        distance = tf.abs(predicted[..., len(COLORS) + 1:] - expected[..., 1:])
        smooth = tf.where(distance < 1, 0.5 * tf.square(distance), distance - 0.5)
        localization = tf.reduce_sum(tf.where(positive, tf.reduce_sum(smooth, axis=-1), 0.0))
        return (classification + 0.65 * localization) / tf.maximum(1.0, tf.reduce_sum(tf.cast(positive, tf.float32)))

    images, labels = training_examples(args.work, args.round, args.count)
    learning_rate = 0.003 if args.round == 1 else 0.002
    optimizer = tf.keras.optimizers.AdamW(learning_rate=learning_rate, weight_decay=0.0001, clipnorm=10)
    network.compile(optimizer=optimizer, loss=loss)
    rng = np.random.default_rng(seed)
    for epoch in range(args.epochs):
        batches = rng.permutation(len(images))
        network.reset_metrics()
        for start in range(0, len(batches), args.batch):
            batch = batches[start:start + args.batch]
            value = network.train_on_batch(images[batch], labels[batch])
        print(f"Ronda {args.round}, época {epoch + 1}/{args.epochs}, perda {value:.3f}", flush=True)
        if (epoch + 1) * 3 >= args.epochs * 2:
            optimizer.learning_rate.assign(learning_rate * 0.35)
        network.save_weights(args.work / f"runde-{args.round}.weights.h5")


def evaluation_examples(work, seed):
    folder = work / ("calibracao" if seed == CALIBRATION_SEED else f"avaliacao-{seed}")
    manifest_path = folder / "manifest.json"
    if manifest_path.exists():
        for entry in json.loads(manifest_path.read_text()):
            name = entry["name"]
            third = folder / f"{name}-3.jpg"
            if not third.is_file():
                with Image.open(folder / f"{name}.jpg") as image:
                    shifted = image.transform(image.size, Image.Transform.AFFINE, (1, 0, 0, 0, 1, 1))
                    shifted.save(third, quality=91)
        return folder
    folder.mkdir(parents=True, exist_ok=True)
    rng = random.Random(seed)
    sizes = [(0.064, 0.11)] * 28 + [(0.125, 0.144)] * 36 + [(0.163, 0.555)] * 80
    cases = [(color, size) for color in ORDER for size in sizes]
    for kind in ("stop", "h7", "object", "empty", "dark", "double", "wrong"):
        cases.extend((kind, (0.07, 0.60)) for _ in range(24))
    manifest = []
    for index, (kind, size) in enumerate(cases):
        width, height = (SIDE, 240) if index % 3 else (240, SIDE)
        image, box = scene(width, height, rng.uniform(*size) * min(width, height), kind, rng)
        stem = f"{kind}-{index:03d}"
        image.save(folder / f"{stem}.jpg", quality=94)
        shifted = image.transform(image.size, Image.Transform.AFFINE, (1, 0, rng.choice((-1, 1)), 0, 1, 0))
        shifted.save(folder / f"{stem}-2.jpg", quality=89)
        shifted = image.transform(image.size, Image.Transform.AFFINE, (1, 0, 0, 0, 1, 1))
        shifted.save(folder / f"{stem}-3.jpg", quality=91)
        size = max(box[2] - box[0], box[3] - box[1]) / min(width, height) if box else None
        manifest.append(dict(name=stem, kind=kind, width=width, height=height, box=box, size=size))
    manifest_path.write_text(json.dumps(manifest, indent=2))
    return folder


def export_color_graph(tf, schema, freeze, weights, context):
    classifier = color_classifier(tf)
    classifier.load_weights(weights)

    @tf.function(input_signature=[
        tf.TensorSpec((1, SIDE, SIDE, 3), tf.uint8, name="image"),
        tf.TensorSpec((1, MAX_DETECTIONS, 4), tf.float32, name="boxes"),
        tf.TensorSpec((1, MAX_DETECTIONS), tf.float32, name="objectness"),
    ])
    def classify(image, boxes, objectness):
        top, left, bottom, right = tf.unstack(boxes[0] * SIDE - 0.5, axis=1)
        if context:
            width, height = right - left, bottom - top
            horizontal = width >= height
            dx = width * tf.where(horizontal, CLASSIFIER_CONTEXT_LONG, CLASSIFIER_CONTEXT_SHORT)
            dy = height * tf.where(horizontal, CLASSIFIER_CONTEXT_SHORT, CLASSIFIER_CONTEXT_LONG)
            left, right = left - dx, right + dx
            top, bottom = top - dy, bottom + dy
        position = (tf.range(CLASSIFIER_SIDE, dtype=tf.float32) + 0.5) / CLASSIFIER_SIDE
        x = tf.clip_by_value(left[:, None] + (right - left)[:, None] * position, 0, SIDE - 1)
        y = tf.clip_by_value(top[:, None] + (bottom - top)[:, None] * position, 0, SIDE - 1)
        x0, y0 = tf.cast(x, tf.int32), tf.cast(y, tf.int32)
        x1, y1 = tf.minimum(x0 + 1, SIDE - 1), tf.minimum(y0 + 1, SIDE - 1)
        dx, dy = x - tf.floor(x), y - tf.floor(y)

        def pixels(col, row):
            shape = (MAX_DETECTIONS, CLASSIFIER_SIDE, CLASSIFIER_SIDE)
            grid = tf.stack((tf.broadcast_to(row[:, :, None], shape), tf.broadcast_to(col[:, None, :], shape)), axis=-1)
            return tf.cast(tf.gather_nd(image[0], grid), tf.float32)

        high = pixels(x0, y0) * (1 - dx[:, None, :, None]) + pixels(x1, y0) * dx[:, None, :, None]
        low = pixels(x0, y1) * (1 - dx[:, None, :, None]) + pixels(x1, y1) * dx[:, None, :, None]
        crop = high * (1 - dy[:, :, None, None]) + low * dy[:, :, None, None]
        probs = tf.nn.softmax(classifier(crop, training=False))
        index = tf.argmax(probs, axis=1, output_type=tf.int32)
        category = tf.cast(tf.maximum(0, index - 1), tf.float32)[None]
        score = tf.where(index > 0, tf.reduce_max(probs, axis=1)[None] * tf.sqrt(objectness), 0.0)
        return category, score

    converter = tf.lite.TFLiteConverter.from_concrete_functions([freeze(classify.get_concrete_function())])
    return schema.ModelT.InitFromObj(schema.Model.GetRootAsModel(converter.convert(), 0))


def append_color_graph(model, color_model, bindings, outputs):
    graph, color_graph = model.subgraphs[0], color_model.subgraphs[0]
    # Bind the classifier to the original input and to the named outputs of the locator.
    tensor_indices = {index: bindings[color_graph.tensors[index].name.decode()] for index in color_graph.inputs}
    tensor_indices.update(zip(color_graph.outputs, outputs))
    buffer_offset = len(model.buffers) - 1
    opcode_offset = len(model.operatorCodes)
    model.buffers.extend(color_model.buffers[1:])
    model.operatorCodes.extend(color_model.operatorCodes)
    for index, tensor in enumerate(color_graph.tensors):
        if index in tensor_indices:
            continue
        tensor_indices[index] = len(graph.tensors)
        if tensor.buffer:
            tensor.buffer += buffer_offset
        graph.tensors.append(tensor)
    for op in color_graph.operators:
        op.opcodeIndex += opcode_offset
        op.inputs = [tensor_indices[index] if index >= 0 else index for index in op.inputs]
        op.outputs = [tensor_indices[index] for index in op.outputs]
        graph.operators.append(op)


def export(args):
    import flatbuffers
    from flatbuffers import flexbuffers
    import tensorflow as tf
    from tensorflow.lite.python import schema_py_generated as schema
    from tensorflow.python.framework.convert_to_constants import convert_variables_to_constants_v2
    from tensorflow_lite_support.metadata.python.metadata_writers import object_detector

    network = detector(tf)
    network.load_weights(args.work / f"runde-{args.round}.weights.h5")
    with_classifier = args.with_classifier or args.refined_classifier or args.two_lamps

    @tf.function(input_signature=[tf.TensorSpec((1, SIDE, SIDE, 3), tf.float32)])
    def pyramid(image):
        boxes, scores = [], []
        for scale in SCALES:
            data = image if scale == 1 else tf.nn.avg_pool2d(image, scale, scale, "VALID")
            prediction = network(data, training=False)
            boxes.append(prediction[..., len(COLORS) + 1:])
            probs = tf.nn.softmax(prediction[..., :len(COLORS) + 1])
            scores.append(1 - probs[..., :1] if with_classifier else probs)
        return tf.concat(boxes, axis=1), tf.concat(scores, axis=1)

    def representative_images():
        rng = random.Random(97631)
        for index in range(96):
            width, height = (320, 240) if index % 2 else (240, 320)
            image, _ = scene(width, height, rng.uniform(0.06, 0.62) * 240, rng.choice((*ORDER, "dark", "double", "object")), rng)
            canvas = Image.new("RGB", (SIDE, SIDE))
            canvas.paste(image, ((SIDE - width) // 2, (SIDE - height) // 2))
            yield [np.asarray(canvas, dtype=np.float32)[None]]

    frozen = convert_variables_to_constants_v2(pyramid.get_concrete_function())
    converter = tf.lite.TFLiteConverter.from_concrete_functions([frozen])
    converter.optimizations = [tf.lite.Optimize.DEFAULT]
    converter.representative_dataset = representative_images
    converter.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS_INT8]
    converter.inference_input_type = tf.uint8
    converter.inference_output_type = tf.float32
    model = schema.ModelT.InitFromObj(schema.Model.GetRootAsModel(converter.convert(), 0))
    graph = model.subgraphs[0]
    box_tensor, score_tensor = graph.outputs
    if graph.tensors[box_tensor].shape[-1] != 4:
        box_tensor, score_tensor = score_tensor, box_tensor

    def add_tensor(name, shape, data=None):
        tensor = schema.TensorT()
        tensor.name = name
        tensor.type = schema.TensorType.FLOAT32
        tensor.shape = shape
        tensor.hasRank = True
        if data is not None:
            buffer = schema.BufferT()
            buffer.data = np.frombuffer(data.tobytes(), np.uint8)
            tensor.buffer = len(model.buffers)
            model.buffers.append(buffer)
        graph.tensors.append(tensor)
        return len(graph.tensors) - 1

    # MediaPipe consumes the four standard TFLite_Detection_PostProcess outputs.
    coordinates = np.concatenate([anchors(SIDE // scale) * (scale / SIDE) for scale in SCALES])
    anchor_tensor = add_tensor("anchors", list(coordinates.shape), coordinates)
    limit = MAX_DETECTIONS
    location, category, score, count = [add_tensor(name, shape) for name, shape in (
        ("location", [1, limit, 4]), ("category", [1, limit]), ("score", [1, limit]), ("number of detections", [1]),
    )]
    graph.outputs = [location, category, score, count]
    code = schema.OperatorCodeT()
    code.builtinCode = code.deprecatedBuiltinCode = schema.BuiltinOperator.CUSTOM
    code.customCode = "TFLite_Detection_PostProcess"
    op = schema.OperatorT()
    op.opcodeIndex = len(model.operatorCodes)
    op.inputs = [box_tensor, score_tensor, anchor_tensor]
    if with_classifier:
        proposal_class = add_tensor("proposal category", [1, limit])
        proposal_score = add_tensor("proposal score", [1, limit])
        op.outputs = [location, proposal_class, proposal_score, count]
    else:
        op.outputs = graph.outputs
    op.customOptions = np.frombuffer(flexbuffers.Dumps(dict(
        max_detections=limit, max_classes_per_detection=1, detections_per_class=limit,
        use_regular_nms=False, nms_score_threshold=0.15, nms_iou_threshold=0.24,
        num_classes=1 if with_classifier else len(COLORS),
        y_scale=10.0, x_scale=10.0, h_scale=5.0, w_scale=5.0,
    )), np.uint8)
    model.operatorCodes.append(code)
    graph.operators.append(op)
    if with_classifier:
        name = "cores-controlos" if args.two_lamps else "cores-afinadas" if args.refined_classifier else "cores"
        color_model = export_color_graph(tf, schema, convert_variables_to_constants_v2, args.work / f"{name}.weights.h5",
                                         args.refined_classifier or args.two_lamps)
        append_color_graph(model, color_model, {"image": graph.inputs[0], "boxes": location, "objectness": proposal_score},
                           (category, score))
    builder = flatbuffers.Builder(0)
    builder.Finish(model.Pack(builder), b"TFL3")
    label_file = args.work / "semaforo-labels.txt"
    label_file.write_text("\n".join(COLORS) + "\n")
    writer = object_detector.MetadataWriter.create_for_inference(builder.Output(), [0.0], [1.0], [str(label_file)])
    suffix = f"-{name}" if with_classifier else ""
    output = args.work / f"semaforo-r{args.round}{suffix}.tflite"
    output.write_bytes(writer.populate())
    print(output, output.stat().st_size, "bytes", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("command", choices=("train", "train-color", "export", "calibration", "evaluation"))
    parser.add_argument("--round", type=int, choices=(1, 2), default=1)
    parser.add_argument("--count", type=int, default=3072)
    parser.add_argument("--epochs", type=int, default=7)
    parser.add_argument("--batch", type=int, default=32)
    parser.add_argument("--with-classifier", action="store_true")
    parser.add_argument("--refined-classifier", action="store_true")
    parser.add_argument("--two-lamps", action="store_true")
    parser.add_argument("--mine", type=Path)
    args = parser.parse_args()
    args.work.mkdir(parents=True, exist_ok=True)
    if args.command == "train":
        train(args)
    elif args.command == "train-color":
        train_color(args)
    elif args.command == "export":
        export(args)
    else:
        print(evaluation_examples(args.work, CALIBRATION_SEED if args.command == "calibration" else TEST_SEED))


if __name__ == "__main__":
    main()
