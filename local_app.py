"""Local-only server: serves the built frontend, downloads audio and exports clips.

No AWS, Docker or cookies needed. Start it with `bash local_deploy.sh`.
"""
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import wave
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from shutil import rmtree
from urllib.parse import quote

import numpy as np
import yt_dlp
from flask import Flask, jsonify, request, send_from_directory

DIST = Path(__file__).resolve().parent / "frontend" / "dist"
PORT = int(os.getenv("PORT", "5055"))  # 5000 is taken by AirPlay on macOS
DOWNLOAD_LIMIT_MINUTES = 180
MIN_CLIP_MS = 10
EXPORT_TTL_SECONDS = 600
FREQ_MAX = 20000

# Removed automatically when the server exits.
_tmp = tempfile.TemporaryDirectory(prefix="youtube-cutter-")
SOURCES = Path(_tmp.name) / "sources"  # <id>.wav, <id>.peaks, <id>.json
EXPORTS = Path(_tmp.name) / "exports"  # <token>/<file>
SOURCES.mkdir()
EXPORTS.mkdir()

app = Flask(__name__, static_folder=None)
locks = {}  # one download at a time per video
jobs = {}  # yt_id -> {"stage", "percent", "cancel"}


class UserError(Exception):
    """A problem worth showing in the UI."""


@app.errorhandler(UserError)
def show_user_error(e):
    return jsonify({"error": str(e)}), 400


def slugify(title):
    title = re.sub(r"[\s-]+", "_", title.strip().lower())
    return re.sub(r"[^a-z0-9_]", "", title).strip("_")[:40].strip("_")


def safe_filename(name):
    name = re.sub(r'[\x00-\x1f\x7f/\\:*?"<>|]', "", str(name)).strip(" .")
    return name[:120] or "clip"


def check_id(yt_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", str(yt_id)):
        raise UserError("That is not a valid YouTube link")
    return yt_id


def run_ffmpeg(*args):
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", *map(str, args)]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode:
        raise UserError(f"ffmpeg failed: {result.stderr.strip()[-300:]}")


# ---------- loading a video ----------


def write_peaks(wav_path, peaks_path):
    """Write interleaved int16 min/max pairs, about 1000 per second."""
    with wave.open(str(wav_path)) as w, open(peaks_path, "wb") as out:
        rate, channels, frames = w.getframerate(), w.getnchannels(), w.getnframes()
        if w.getsampwidth() != 2 or not frames:
            raise UserError("The downloaded audio could not be read")
        per_peak = rate // 1000
        while chunk := w.readframes(per_peak * 8192):
            samples = np.frombuffer(chunk, dtype="<i2")
            width = per_peak * channels
            if samples.size % width:
                samples = np.pad(samples, (0, width - samples.size % width), mode="edge")
            blocks = samples.reshape(-1, width)
            np.column_stack((blocks.min(axis=1), blocks.max(axis=1))).astype("<i2").tofile(out)
    return {"durationMs": int(frames * 1000 / rate), "peaksPerMs": rate / per_peak / 1000}


def load_source(yt_id):
    """Download a video's audio once; later calls reuse it."""
    meta_path = SOURCES / f"{yt_id}.json"
    with locks.setdefault(yt_id, threading.Lock()):
        if meta_path.exists():
            return json.loads(meta_path.read_text())

        job = jobs[yt_id] = {"stage": "Finding video", "percent": None, "cancel": False}

        def on_progress(d):
            if job["cancel"]:
                raise yt_dlp.utils.DownloadCancelled("Cancelled")
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            job["stage"] = "Downloading"
            if total:
                job["percent"] = min(100, round(100 * d.get("downloaded_bytes", 0) / total))

        try:
            with tempfile.TemporaryDirectory(dir=SOURCES) as work:
                options = {
                    "format": "bestaudio/best",
                    "outtmpl": f"{work}/audio.%(ext)s",
                    "noplaylist": True,
                    "progress_hooks": [on_progress],
                }
                # Opt-in, for videos YouTube only serves to signed-in users.
                browser = os.getenv("COOKIES_FROM_BROWSER")
                if browser:
                    options["cookiesfrombrowser"] = (browser,)

                with yt_dlp.YoutubeDL(options) as ydl:
                    info = ydl.extract_info(f"https://www.youtube.com/watch?v={yt_id}", download=False)
                    if info.get("is_live"):
                        raise UserError("Live streams can't be cut until they have ended")
                    if (info.get("duration") or 0) > DOWNLOAD_LIMIT_MINUTES * 60:
                        raise UserError(f"This video is over the limit of {DOWNLOAD_LIMIT_MINUTES} minutes")
                    if job["cancel"]:
                        raise UserError("Cancelled")
                    ydl.process_ie_result(info, download=True)

                downloaded = next(Path(work).glob("audio.*"), None)
                if not downloaded:
                    raise UserError("YouTube did not return any audio")
                job.update(stage="Drawing waveform", percent=None)
                wav = Path(work) / "source.wav"
                # WAV seeks exactly, both in the browser and when cutting.
                run_ffmpeg("-i", downloaded, "-vn", "-c:a", "pcm_s16le", wav)
                peaks = Path(work) / "peaks"
                title = info.get("title") or yt_id
                meta = {"id": yt_id, "title": title, "slug": slugify(title) or yt_id, **write_peaks(wav, peaks)}
                if job["cancel"]:
                    raise UserError("Cancelled")
                wav.rename(SOURCES / f"{yt_id}.wav")
                peaks.rename(SOURCES / f"{yt_id}.peaks")
                meta_path.write_text(json.dumps(meta))
                return meta
        except yt_dlp.utils.DownloadCancelled:
            raise UserError("Cancelled")
        except yt_dlp.utils.YoutubeDLError as e:
            raise UserError(re.sub(r"\x1b\[[0-9;]*m", "", str(e)))
        finally:
            jobs.pop(yt_id, None)


@app.post("/api/load")
def api_load():
    return jsonify(load_source(check_id(request.get_json().get("id"))))


@app.get("/api/progress/<yt_id>")
def api_progress(yt_id):
    job = jobs.get(yt_id) or {}
    return jsonify({"stage": job.get("stage"), "percent": job.get("percent")})


@app.post("/api/cancel")
def api_cancel():
    job = jobs.get(request.get_json().get("id"))
    if job:
        job["cancel"] = True
    return jsonify({"ok": True})


@app.get("/api/source/<yt_id>.<any(wav, peaks):kind>")
def api_source(yt_id, kind):
    return send_from_directory(SOURCES, f"{check_id(yt_id)}.{kind}", mimetype="audio/wav" if kind == "wav" else None)


# ---------- exporting ----------


def effect_filters(fx):
    """Cut happens first; then reverse, speed and frequency filters, skipping defaults."""
    try:
        speed = float(fx.get("speed", 1))
        low, high = float(fx.get("lowCut", 0)), float(fx.get("highCut", FREQ_MAX))
    except (TypeError, ValueError):
        raise UserError("Invalid effect settings")
    if not (0.5 <= speed <= 2 and 0 <= low <= FREQ_MAX and 0 < high <= FREQ_MAX):
        raise UserError("Invalid effect settings")
    filters = []
    if fx.get("reverse"):
        filters.append("areverse")
    if speed != 1:
        filters.append(f"atempo={speed}")
    if low > 0:
        filters.append(f"highpass=f={low}")
    if high < FREQ_MAX:
        filters.append(f"lowpass=f={high}")
    return ",".join(filters)


@app.post("/api/export")
def api_export():
    data = request.get_json()
    yt_id = check_id(data.get("id"))
    fmt = data.get("format")
    clips = data.get("clips") or []
    if fmt not in ("wav", "mp3") or not clips:
        raise UserError("Nothing to export")
    duration = load_source(yt_id)["durationMs"]  # fetches again if the server was restarted
    filters = effect_filters(data.get("fx") or {})

    # Finished downloads are only needed briefly.
    for old in EXPORTS.iterdir():
        if time.time() - old.stat().st_mtime > EXPORT_TTL_SECONDS:
            rmtree(old, ignore_errors=True)

    token = uuid.uuid4().hex
    folder = EXPORTS / token
    folder.mkdir()

    work, used = [], set()
    for clip in clips:
        try:
            start, end = max(0, round(clip["in"])), min(duration, round(clip["out"]))
        except (KeyError, TypeError, ValueError):
            raise UserError("Invalid clip times")
        if end - start < MIN_CLIP_MS:
            raise UserError("A clip is too short to export")
        base = name = safe_filename(clip.get("name", ""))
        n = 2
        while name.lower() in used:  # macOS file names ignore case
            name, n = f"{base}_{n}", n + 1
        used.add(name.lower())
        work.append((start, end, folder / f"{name}.{fmt}"))

    def cut(item):
        start, end, path = item
        args = ["-ss", f"{start / 1000:.3f}", "-t", f"{(end - start) / 1000:.3f}", "-i", SOURCES / f"{yt_id}.wav"]
        if filters:
            args += ["-af", filters]
        args += ["-c:a", "libmp3lame", "-q:a", "0"] if fmt == "mp3" else ["-c:a", "pcm_s16le"]
        run_ffmpeg(*args, path)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(cut, work))

    result = work[0][2]
    if len(work) > 1:
        result = folder / f"{safe_filename(data.get('zipName') or 'clips')}.zip"
        with zipfile.ZipFile(result, "w", zipfile.ZIP_STORED) as archive:
            for _, _, path in work:
                archive.write(path, path.name)
                path.unlink()
    return jsonify({"url": f"/api/exports/{token}/{quote(result.name)}", "name": result.name})


@app.get("/api/exports/<token>/<name>")
def api_download(token, name):
    return send_from_directory(EXPORTS, f"{token}/{name}", as_attachment=True)


# ---------- frontend ----------


@app.get("/")
@app.get("/<path:path>")
def frontend(path="index.html"):
    return send_from_directory(DIST, path)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # so the temp folder is cleaned up
    print(f"\n  Open http://127.0.0.1:{PORT}  (Ctrl+C to stop)\n", flush=True)
    app.run(host="127.0.0.1", port=PORT, threaded=True)
