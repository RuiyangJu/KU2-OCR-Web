import cv2
import numpy as np


def detector_input(images, imgsz=1280, stride=32):
    auto = len({image.shape for image in images}) == 1
    processed = []
    for image in images:
        h, w = image.shape[:2]
        target = (
            ((h + stride - 1) // stride * stride, (w + stride - 1) // stride * stride)
            if imgsz == "auto"
            else (imgsz, imgsz)
        )
        gain = min(target[0] / h, target[1] / w)
        new_w, new_h = round(w * gain), round(h * gain)
        dw, dh = target[1] - new_w, target[0] - new_h
        if auto:
            dw, dh = dw % stride, dh % stride
        left, right = round(dw / 2 - 0.1), round(dw / 2 + 0.1)
        top, bottom = round(dh / 2 - 0.1), round(dh / 2 + 0.1)
        resized = (
            image
            if (new_h, new_w) == (h, w)
            else cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        )
        processed.append(
            cv2.copyMakeBorder(
                resized,
                top,
                bottom,
                left,
                right,
                cv2.BORDER_CONSTANT,
                value=(114, 114, 114),
            )
        )
    tensor = np.stack(processed)[:, :, :, ::-1].transpose(0, 3, 1, 2)
    return np.ascontiguousarray(tensor, dtype=np.float32) / np.float32(255)


def nms(boxes, scores, threshold, limit):
    """Greedy IoU NMS, preserving boxes whose IoU is <= threshold."""
    order = np.argsort(-scores, kind="stable")
    areas = np.maximum(boxes[:, 2] - boxes[:, 0], 0) * np.maximum(
        boxes[:, 3] - boxes[:, 1], 0
    )
    keep = []
    while len(order) and len(keep) < limit:
        index = int(order[0])
        keep.append(index)
        rest = order[1:]
        if not len(rest):
            break
        wh = np.maximum(
            np.minimum(boxes[index, 2:], boxes[rest, 2:])
            - np.maximum(boxes[index, :2], boxes[rest, :2]),
            0,
        )
        intersection = wh[:, 0] * wh[:, 1]
        union = areas[index] + areas[rest] - intersection
        iou = np.divide(
            intersection, union, out=np.zeros_like(intersection), where=union > 0
        )
        order = rest[iou <= threshold]
    return np.asarray(keep, dtype=np.int64)


def detection_boxes(prediction, input_hw, original_hw, conf=0.1, iou=0.6, max_det=3000):
    if (
        prediction.ndim != 2
        or prediction.shape[0] < 5
        or not np.isfinite(prediction).all()
    ):
        raise ValueError("Invalid detector output; expected finite [4+classes,anchors]")
    candidates = prediction.T
    candidates = candidates[candidates[:, 4:].max(axis=1) > conf]
    if not len(candidates):
        return np.empty((0, 6), dtype=np.float32), 0
    classes = candidates[:, 4:].argmax(axis=1)
    scores = candidates[np.arange(len(candidates)), classes + 4]
    centers, sizes = candidates[:, :2], candidates[:, 2:4]
    boxes = np.concatenate((centers - sizes / 2, centers + sizes / 2), axis=1)
    if len(scores) > 30000:
        selected = np.argsort(-scores, kind="stable")[:30000]
        boxes, scores, classes = boxes[selected], scores[selected], classes[selected]
    offsets = classes.astype(np.float32)[:, None] * np.float32(7680)
    keep = nms(boxes + offsets, scores, iou, max_det)
    boxes, scores, classes = boxes[keep], scores[keep], classes[keep]
    h, w = original_hw
    gain = min(input_hw[0] / h, input_hw[1] / w)
    pad_x = round((input_hw[1] - w * gain) / 2 - 0.1)
    pad_y = round((input_hw[0] - h * gain) / 2 - 0.1)
    boxes[:, 0::2] -= pad_x
    boxes[:, 1::2] -= pad_y
    boxes /= gain
    boxes[:, 0::2] = boxes[:, 0::2].clip(0, w)
    boxes[:, 1::2] = boxes[:, 1::2].clip(0, h)
    valid = (boxes[:, 2:] > boxes[:, :2]).all(axis=1)
    invalid_count = int((~valid).sum())
    return (
        np.column_stack((boxes[valid], scores[valid], classes[valid])).astype(
            np.float32
        ),
        invalid_count,
    )


def character_pixels(image, boxes, preprocessing):
    """Match the original CPU cropper: floor/ceil, RGB, pad, bilinear, normalize."""
    h, w = image.shape[:2]
    bounds = np.concatenate((np.floor(boxes[:, :2]), np.ceil(boxes[:, 2:4])), axis=1)
    bounds[:, 0::2] = bounds[:, 0::2].clip(0, w)
    bounds[:, 1::2] = bounds[:, 1::2].clip(0, h)
    bounds = bounds.astype(np.int64)
    size, fill = preprocessing["image_size"], preprocessing["padding_fill"]
    pixels = np.empty((len(bounds), size, size, 3), dtype=np.uint8)
    for index, (x1, y1, x2, y2) in enumerate(bounds):
        if x2 <= x1 or y2 <= y1:
            raise ValueError("Empty character crop")
        patch = image[y1:y2, x1:x2, ::-1]
        ph, pw = patch.shape[:2]
        if preprocessing["square_pad"] and ph != pw:
            side = max(ph, pw)
            left, top = (side - pw) // 2, (side - ph) // 2
            patch = cv2.copyMakeBorder(
                patch,
                top,
                side - ph - top,
                left,
                side - pw - left,
                cv2.BORDER_CONSTANT,
                value=(fill, fill, fill),
            )
        cv2.resize(
            patch, (size, size), dst=pixels[index], interpolation=cv2.INTER_LINEAR
        )
    result = np.ascontiguousarray(pixels.transpose(0, 3, 1, 2), dtype=np.float32)
    result /= np.float32(255)
    result -= np.asarray(preprocessing["mean"], dtype=np.float32)[None, :, None, None]
    result /= np.asarray(preprocessing["std"], dtype=np.float32)[None, :, None, None]
    return result


def classification_predictions(logits, labels):
    if (
        logits.ndim != 2
        or logits.shape[1] != len(labels)
        or not np.isfinite(logits).all()
    ):
        raise ValueError("Invalid classifier logits")
    probabilities = np.exp(logits - logits.max(axis=1, keepdims=True))
    probabilities /= probabilities.sum(axis=1, keepdims=True)
    count = min(5, len(labels))
    top = np.argpartition(-probabilities, count - 1, axis=1)[:, :count]
    predictions = []
    for row, indices in zip(probabilities, top):
        indices = indices[np.argsort(-row[indices], kind="stable")]
        choices = [
            dict(
                class_id=int(i),
                unicode=labels[i],
                character=chr(int(labels[i][2:], 16)),
                confidence=float(row[i]),
            )
            for i in indices
        ]
        predictions.append({**choices[0], "top5": choices})
    return predictions
