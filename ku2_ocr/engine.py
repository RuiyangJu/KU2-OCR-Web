import json
import math
from pathlib import Path
from time import perf_counter

import openvino as ov

from .processing import (
    detector_input,
    detection_boxes,
    character_pixels,
    classification_predictions,
)
from .ordering import order_page


class OCR:
    def __init__(
        self,
        models_dir=None,
        device="CPU",
        cpu_threads=4,
        imgsz=1280,
        detection_conf=0.1,
        classification_conf=0.5,
        iou=0.6,
        max_det=3000,
        classification_batch_size=512,
        detector_path=None,
        classifier_path=None,
    ):
        for name, value in [
            ("cpu_threads", cpu_threads),
            ("max_det", max_det),
            ("classification_batch_size", classification_batch_size),
        ]:
            if type(value) is not int or value < 1:
                raise ValueError(f"{name} must be a positive integer")
        if imgsz != "auto" and (type(imgsz) is not int or imgsz < 1 or imgsz % 32):
            raise ValueError("imgsz must be auto or a positive multiple of 32")
        for value in (detection_conf, classification_conf, iou):
            if not math.isfinite(value) or not 0 <= value <= 1:
                raise ValueError("Confidence and IoU must be finite values in [0,1]")
        self.models_dir = Path(
            models_dir or Path(__file__).resolve().parents[1] / "models"
        )
        self.metadata = json.loads((self.models_dir / "metadata.json").read_text())
        self.labels = self.metadata["classifier"]["labels"]
        self.preprocessing = self.metadata["classifier"]["preprocessing"]
        self.stride = self.metadata["detector"]["stride"]
        self.imgsz, self.conf, self.iou, self.max_det = (
            imgsz,
            detection_conf,
            iou,
            max_det,
        )
        self.classification_conf = classification_conf
        self.classification_batch_size = classification_batch_size
        if device.upper() != "CPU":
            raise ValueError(
                "This package uses OpenVINO CPU; use --device CPU (CUDA device 0 is not supported)"
            )
        self.device = "CPU"
        core = ov.Core()
        config = {
            "PERFORMANCE_HINT": "LATENCY",
            "NUM_STREAMS": "1",
            "INFERENCE_NUM_THREADS": cpu_threads,
            "INFERENCE_PRECISION_HINT": "f32",
        }
        self.detector_path = Path(
            detector_path or self.models_dir / self.metadata["detector"]["file"]
        )
        self.classifier_path = Path(
            classifier_path or self.models_dir / self.metadata["classifier"]["file"]
        )
        for path in (self.detector_path, self.classifier_path):
            if path.suffix != ".xml":
                raise ValueError(
                    "Expected OpenVINO .xml model, not a PyTorch checkpoint"
                )
        self.detector = core.compile_model(self.detector_path, "CPU", config)
        self.classifier = core.compile_model(self.classifier_path, "CPU", config)
        self.detector_request = self.detector.create_infer_request()
        self.classifier_request = self.classifier.create_infer_request()

    def recognize(self, bgr_image, image_id="image", source_image="<memory>"):
        return self.recognize_batch([bgr_image], [image_id], [source_image])[0]

    def recognize_batch(self, images, image_ids, sources):
        if not len(images) or not (len(images) == len(image_ids) == len(sources)):
            raise ValueError("Images, IDs and sources must be nonempty and row aligned")
        times = {}
        started = perf_counter()
        tensor = detector_input(images, self.imgsz, self.stride)
        times["detection_preprocess_seconds"] = perf_counter() - started
        started = perf_counter()
        self.detector_request.infer({0: tensor})
        raw = self.detector_request.get_output_tensor(0).data
        times["detection_inference_seconds"] = perf_counter() - started
        expected_classes = len(self.metadata["detector"]["classes"])
        if raw.shape[:2] != (len(images), 4 + expected_classes):
            raise ValueError(f"Unexpected detector output: {raw.shape}")
        results = []
        for index, (image, image_id, source) in enumerate(
            zip(images, image_ids, sources)
        ):
            page_times = {k: v / len(images) for k, v in times.items()}
            started = perf_counter()
            boxes, invalid = detection_boxes(
                raw[index],
                tensor.shape[2:],
                image.shape[:2],
                self.conf,
                self.iou,
                self.max_det,
            )
            page_times["detection_postprocess_seconds"] = perf_counter() - started
            predictions, crop_seconds, classification_seconds = [], 0.0, 0.0
            for start in range(0, len(boxes), self.classification_batch_size):
                selected = boxes[start : start + self.classification_batch_size]
                started = perf_counter()
                pixels = character_pixels(image, selected[:, :4], self.preprocessing)
                crop_seconds += perf_counter() - started
                started = perf_counter()
                self.classifier_request.infer({0: pixels})
                logits = self.classifier_request.get_output_tensor(0).data
                if logits.shape[0] != len(selected):
                    raise ValueError(
                        "Classifier returned a different number of characters"
                    )
                predictions.extend(classification_predictions(logits, self.labels))
                classification_seconds += perf_counter() - started
            page_times["crop_seconds"] = crop_seconds
            page_times["classification_seconds"] = classification_seconds
            characters = []
            for box, prediction in zip(boxes, predictions):
                if prediction["confidence"] >= self.classification_conf:
                    characters.append(
                        dict(
                            character_id=str(len(characters)),
                            bbox_xyxy=box[:4].tolist(),
                            detection_class_id=int(box[5]),
                            detection_confidence=float(box[4]),
                            classification=prediction,
                        )
                    )
            record = dict(
                image_id=image_id,
                source_image=str(source),
                original_size_hw=list(image.shape[:2]),
                bbox_format="xyxy",
                coordinate_space="original_pixels",
                num_detections=len(characters),
                reading_order_applied=False,
                characters=characters,
                num_detections_before_classification_filter=len(boxes),
                num_filtered_by_classification_confidence=len(boxes) - len(characters),
                num_detections_before_box_validation=len(boxes) + invalid,
                num_invalid_detection_boxes_removed=invalid,
            )
            if self.imgsz == "auto":
                record["detection_input_size_hw"] = list(tensor.shape[2:])
            started = perf_counter()
            ordered = order_page(record)
            page_times["ordering_seconds"] = perf_counter() - started
            results.append((record, ordered, page_times))
        return results
