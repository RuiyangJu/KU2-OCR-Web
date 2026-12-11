from __future__ import annotations

import argparse
import asyncio
import io
import json
import logging
import os
import re
import shutil
import threading
import warnings
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("KU2_OUTPUT_DIR", ROOT / "outputs")).resolve()
MODELS = ROOT / "models"
MAX_FILE_BYTES = 30 * 1024 * 1024
MAX_TOTAL_BYTES = 150 * 1024 * 1024
MAX_FILES = 30
MAX_ACTIVE_JOBS = 4
Image.MAX_IMAGE_PIXELS = 25_000_000


def bilingual(ja, en):
    return f"{ja}\n{en}"


LOG = logging.getLogger("ku2_web")
jobs: dict[str, dict] = {}
active_requests: dict[str, int] = {}
lock = threading.RLock()
executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ku2-ocr")
engine = None
engine_state = "unloaded"


def delete_cleared_jobs():
    """Delete only jobs explicitly cleared by the user, after readers/inference finish."""
    failures = []
    with lock:
        for job_id, job in list(jobs.items()):
            if not job.get("clear_requested"):
                continue
            if job["status"] in {"running", "uploading"} or active_requests.get(
                job_id, 0
            ):
                continue
            try:
                shutil.rmtree(DATA / job_id)
            except FileNotFoundError:
                pass
            except OSError:
                LOG.exception("Could not delete the cleared task folder: %s", job_id)
                failures.append(job_id)
                continue
            jobs.pop(job_id, None)
    return failures


def save_job(job):
    directory = DATA / job["id"]
    directory.mkdir(parents=True, exist_ok=True)
    temporary = directory / "job.tmp"
    temporary.write_text(
        json.dumps(job, ensure_ascii=False, allow_nan=False), encoding="utf-8"
    )
    temporary.replace(directory / "job.json")


def update(job_id, **values):
    with lock:
        jobs[job_id].update(values)
        save_job(jobs[job_id])


def get_job(job_id):
    if not re.fullmatch(r"[a-f0-9]{32}", job_id):
        raise HTTPException(404, bilingual("タスクが見つかりません", "Task not found"))
    with lock:
        if job_id not in jobs:
            path = DATA / job_id / "job.json"
            if not path.is_file():
                raise HTTPException(
                    404, bilingual("タスクが見つかりません", "Task not found")
                )
            job = json.loads(path.read_text(encoding="utf-8"))
            if job["status"] in {"queued", "running", "uploading"}:
                job.update(
                    status="interrupted",
                    message=bilingual(
                        "サービスが再起動しました。未完了の画像を再送信してください。",
                        "The service restarted. Please resubmit unfinished images.",
                    ),
                )
            jobs[job_id] = job
        # Do not give request handlers a live mutable reference.
        return json.loads(json.dumps(jobs[job_id], ensure_ascii=False))


def load_engine():
    global engine, engine_state
    if engine is None:
        engine_state = "loading"
        try:
            import cv2
            from ku2_ocr.engine import OCR

            cv2.setNumThreads(1)
            engine = OCR(
                models_dir=MODELS,
                cpu_threads=int(os.environ.get("KU2_CPU_THREADS", "4")),
            )
            engine_state = "ready"
        except Exception:
            engine_state = "error"
            raise
    return engine


def read_image(data):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(data)) as source:
            if source.format not in {"JPEG", "PNG", "WEBP", "BMP", "TIFF"}:
                raise ValueError(
                    bilingual(
                        "JPG、PNG、WebP、BMP、TIFF のみ対応しています",
                        "Only JPG, PNG, WebP, BMP, and TIFF images are supported",
                    )
                )
            if getattr(source, "n_frames", 1) != 1:
                raise ValueError(
                    bilingual(
                        "複数ページやアニメーションの画像は、先に 1 ページずつに分割してください",
                        "Split multi-page or animated images into individual pages first",
                    )
                )
            source.load()
            oriented = ImageOps.exif_transpose(source).convert("RGBA")
            image = Image.new("RGB", oriented.size, "white")
            image.paste(oriented, mask=oriented.getchannel("A"))
            return image


def run_job(job_id):
    started = perf_counter()
    try:
        with lock:
            if job_id not in jobs or jobs[job_id].get("clear_requested"):
                return
            update(
                job_id,
                status="running",
                progress=2,
                message=bilingual("モデルを読み込み中…", "Loading models…"),
            )
        ocr = load_engine()
        job = get_job(job_id)
        settings = job["settings"]
        total = len(job["pages"])
        for index, page in enumerate(job["pages"]):
            if get_job(job_id)["cancel_requested"]:
                break
            update(
                job_id,
                message=bilingual(
                    f'{index + 1}/{total} ページを認識中：{page["filename"]}',
                    f'Recognizing page {index + 1}/{total}: {page["filename"]}',
                ),
                progress=5 + round(90 * index / total),
            )
            page_started = perf_counter()
            try:
                import numpy as np

                with Image.open(DATA / job_id / f"{index}.png") as image:
                    bgr = np.asarray(image.convert("RGB"))[:, :, ::-1].copy()
                record, ordered, times = ocr.recognize(
                    bgr, f"page-{index + 1}", page["filename"]
                )
                result = dict(
                    filename=page["filename"],
                    predictions=record,
                    reading_order=ordered,
                    timings=times,
                    elapsed_seconds=perf_counter() - page_started,
                    settings=settings,
                    backend="OpenVINO CPU FP32",
                )
                (DATA / job_id / f"{index}.json").write_text(
                    json.dumps(result, ensure_ascii=False, allow_nan=False),
                    encoding="utf-8",
                )
                page.update(
                    status="done",
                    characters=len(record["characters"]),
                    elapsed_seconds=result["elapsed_seconds"],
                )
            except Exception:
                LOG.exception("Page inference failed: %s/%s", job_id, index)
                page.update(
                    status="error",
                    error=bilingual(
                        "このページの認識に失敗しました。サービスログを確認して再試行してください。",
                        "Recognition failed for this page. Check the service log and try again.",
                    ),
                )
            with lock:
                jobs[job_id]["pages"][index] = page
                save_job(jobs[job_id])
            update(
                job_id,
                completed=index + 1,
                progress=5 + round(90 * (index + 1) / total),
            )
        job = get_job(job_id)
        failed = sum(p["status"] == "error" for p in job["pages"])
        cancelled = job["cancel_requested"] and job["completed"] < total
        status = (
            "cancelled"
            if cancelled
            else (
                "partial"
                if failed and failed < total
                else "error" if failed else "done"
            )
        )
        message = (
            bilingual(
                "タスクを停止しました。完了したページは引き続き確認できます。",
                "Task stopped. Completed pages are still available.",
            )
            if cancelled
            else (
                bilingual(
                    f"処理完了・{failed} ページで失敗しました。",
                    f"Processing finished; {failed} pages failed.",
                )
                if failed
                else bilingual("すべての認識が完了しました", "All pages recognized")
            )
        )
        update(
            job_id,
            status=status,
            message=message,
            progress=100 if not cancelled else job["progress"],
            elapsed_seconds=perf_counter() - started,
        )
    except Exception:
        LOG.exception("Job failed: %s", job_id)
        update(
            job_id,
            status="error",
            message=bilingual(
                "モデルの読み込みまたはタスクの実行に失敗しました。モデルとサービスログを確認してください。",
                "Model loading or task execution failed. Check model files and the service log.",
            ),
            elapsed_seconds=perf_counter() - started,
        )
    finally:
        delete_cleared_jobs()


@asynccontextmanager
async def lifespan(app):
    # Keep output folders across page closes and service restarts.
    DATA.mkdir(parents=True, exist_ok=True)
    try:
        yield
    finally:
        await asyncio.to_thread(executor.shutdown, wait=True)
        # Finish deletion only for tasks whose Clear button was already pressed.
        delete_cleared_jobs()
        jobs.clear()
        active_requests.clear()


app = FastAPI(title="KU²OCR-Web", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def local_requests(request: Request, call_next):
    # Reject cross-site form submissions to a service running on the user's machine.
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin and origin != str(request.base_url).rstrip("/"):
            return Response(
                bilingual(
                    "異なるオリジンからのリクエストは許可されていません",
                    "Cross-origin requests are not allowed",
                ),
                status_code=403,
            )
    match = re.fullmatch(r"/api/jobs/([a-f0-9]{32})(?:/.*)?", request.url.path)
    job_id = match.group(1) if match and request.method == "GET" else None
    if job_id:
        with lock:
            active_requests[job_id] = active_requests.get(job_id, 0) + 1
    try:
        response = await call_next(request)
    except BaseException:
        if job_id:
            with lock:
                active_requests[job_id] -= 1
                if not active_requests[job_id]:
                    active_requests.pop(job_id)
        raise
    if job_id:
        # FileResponse opens its file while streaming, after the route returns.
        # Keep the task alive until the entire response has been consumed.
        body = response.body_iterator

        async def release_response():
            try:
                async for chunk in body:
                    yield chunk
            finally:
                with lock:
                    active_requests[job_id] -= 1
                    if not active_requests[job_id]:
                        active_requests.pop(job_id)
                delete_cleared_jobs()

        response.body_iterator = release_response()
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    return response


@app.get("/api/health")
def health():
    required = [
        "metadata.json",
        "detector.xml",
        "detector.bin",
        "classifier.xml",
        "classifier.bin",
    ]
    missing = [name for name in required if not (MODELS / name).is_file()]
    return dict(
        status="ok" if not missing else "missing_models",
        backend="OpenVINO",
        device="CPU",
        engine=engine_state,
        missing_models=missing,
        max_files=MAX_FILES,
        max_file_mb=MAX_FILE_BYTES // 1024**2,
        max_total_mb=MAX_TOTAL_BYTES // 1024**2,
        manual_cleanup=True,
    )


@app.post("/api/jobs", status_code=202)
async def create_job(files: list[UploadFile] = File(...)):
    if not 1 <= len(files) <= MAX_FILES:
        raise HTTPException(
            422,
            bilingual(
                f"画像を 1〜{MAX_FILES} 枚選択してください",
                f"Select between 1 and {MAX_FILES} images",
            ),
        )
    job_id = uuid4().hex
    with lock:
        active = sum(
            job["status"] in {"uploading", "queued", "running"} for job in jobs.values()
        )
        if active >= MAX_ACTIVE_JOBS:
            raise HTTPException(
                429,
                bilingual(
                    "タスクの待ち行列がいっぱいです。しばらくしてから再試行してください",
                    "The task queue is full. Please try again later",
                ),
            )
        jobs[job_id] = dict(
            id=job_id,
            status="uploading",
            pages=[],
            completed=0,
            progress=0,
            message=bilingual("画像を受信中", "Receiving images"),
            cancel_requested=False,
            clear_requested=False,
            settings=dict(
                imgsz=1280, detection_conf=0.1, classification_conf=0.5, iou=0.6
            ),
        )
    directory = DATA / job_id
    total_bytes = 0
    try:
        # Record ownership before writing any images, including interrupted uploads.
        with lock:
            save_job(jobs[job_id])
        for index, upload in enumerate(files):
            data = bytearray()
            while chunk := await upload.read(1024 * 1024):
                data.extend(chunk)
                total_bytes += len(chunk)
                if len(data) > MAX_FILE_BYTES or total_bytes > MAX_TOTAL_BYTES:
                    raise HTTPException(
                        413,
                        bilingual(
                            "画像サイズの上限は 1 枚 30 MB、合計 150 MB です",
                            "Image limits: 30 MB per image and 150 MB per batch",
                        ),
                    )
            try:
                image = await asyncio.to_thread(read_image, bytes(data))
                await asyncio.to_thread(image.save, directory / f"{index}.png")
            except (
                OSError,
                ValueError,
                UnidentifiedImageError,
                Image.DecompressionBombError,
                Image.DecompressionBombWarning,
            ) as error:
                raise HTTPException(
                    422,
                    bilingual(
                        f"{index + 1} 枚目の画像を読み込めませんでした。ファイル形式と画像サイズを確認してください。",
                        f"Could not read image {index + 1}. Check its format and dimensions.",
                    ),
                ) from error
            filename = (
                (upload.filename or f"image-{index + 1}")
                .replace("\\", "/")
                .split("/")[-1]
            )
            filename = (
                "".join(c for c in filename if c.isprintable())[:200]
                or f"image-{index + 1}"
            )
            with lock:
                jobs[job_id]["pages"].append(
                    dict(
                        index=index,
                        filename=filename,
                        status="pending",
                        width=image.width,
                        height=image.height,
                    )
                )
        update(
            job_id,
            status="queued",
            message=bilingual("認識の順番待ち…", "Queued for recognition…"),
        )
        executor.submit(run_job, job_id)
        return get_job(job_id)
    except BaseException:
        with lock:
            jobs.pop(job_id, None)
        shutil.rmtree(directory, ignore_errors=True)
        raise
    finally:
        for upload in files:
            await upload.close()


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    return get_job(job_id)


@app.post("/api/jobs/{job_id}/clear")
def clear_job(job_id: str):
    if not re.fullmatch(r"[a-f0-9]{32}", job_id):
        raise HTTPException(404, bilingual("タスクが見つかりません", "Task not found"))
    try:
        get_job(job_id)
    except HTTPException as error:
        if error.status_code == 404 and not (DATA / job_id).exists():
            return {"cleared": True}
        raise
    with lock:
        jobs[job_id].update(clear_requested=True, cancel_requested=True)
        save_job(jobs[job_id])
        failures = delete_cleared_jobs()
        if job_id in failures:
            raise HTTPException(
                500,
                bilingual(
                    "出力フォルダーを削除できませんでした。サービスログを確認してください。",
                    "Could not delete the output folder. Please check the service log.",
                ),
            )
        return {"cleared": job_id not in jobs}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    job = get_job(job_id)
    if job["status"] in {"queued", "running"}:
        update(
            job_id,
            cancel_requested=True,
            message=bilingual(
                "現在のページが完了したら停止します…",
                "Stopping after the current page…",
            ),
        )
    return get_job(job_id)


def page_info(job_id, index):
    job = get_job(job_id)
    if not 0 <= index < len(job["pages"]):
        raise HTTPException(404, bilingual("ページが見つかりません", "Page not found"))
    return job["pages"][index]


def load_page_result(job_id, index):
    result = json.loads((DATA / job_id / f"{index}.json").read_text(encoding="utf-8"))
    ordered = result["reading_order"]
    if "lines" not in ordered or "text_with_line_breaks" not in ordered:
        # Older saved results need column boundaries, but no OCR inference.
        from ku2_ocr.ordering import order_page

        layout = order_page(result["predictions"], parameters=ordered.get("parameters"))
        if (
            layout["predicted_order"] == ordered["predicted_order"]
            and layout["text"] == ordered["text"]
        ):
            ordered["lines"] = layout["lines"]
            ordered["text_with_line_breaks"] = layout["text_with_line_breaks"]
        else:
            LOG.warning(
                "Column layout differs from saved reading order: %s/%s", job_id, index
            )
    return result


@app.get("/api/jobs/{job_id}/pages/{index}/image")
def page_image(job_id: str, index: int):
    page_info(job_id, index)
    return FileResponse(DATA / job_id / f"{index}.png", media_type="image/png")


@app.get("/api/jobs/{job_id}/pages/{index}/result")
def page_result(job_id: str, index: int):
    page = page_info(job_id, index)
    if page["status"] != "done":
        raise HTTPException(
            409,
            bilingual(
                "このページの認識はまだ完了していません",
                "Recognition has not finished for this page",
            ),
        )
    return load_page_result(job_id, index)


app.mount("/", StaticFiles(directory=ROOT / "static", html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser(description="KU²OCR-Web · OpenVINO CPU")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=9000)
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port)
