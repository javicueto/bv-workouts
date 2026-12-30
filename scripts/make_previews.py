#!/usr/bin/env python3
"""Turn each downloaded exercise video into a small looping animated WebP.

These previews are what the site shows on every card: they autoplay and loop by
themselves (no JavaScript, no <video> element), so a glance tells you what the
movement is. Tapping one swaps in the YouTube player.

The previews ARE published; the source .mp4 files are NOT — they stay in Google
Drive as a backup. See CLAUDE.md.

Why frames + img2webp rather than ffmpeg alone: this Mac's ffmpeg is built
without libwebp, so it can mux WebP but not encode it. Google's img2webp does
the encoding, which is the reference implementation anyway.

Usage:  python3 scripts/make_previews.py [--force]
"""
import concurrent.futures
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading

FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"
IMG2WEBP = "/opt/homebrew/bin/img2webp"

ROOT = pathlib.Path(__file__).resolve().parent.parent
VIDEOS = ROOT / "videos"
PREVIEWS = ROOT / "previews"

# Size, frame rate and quality chosen with Javier on 24 Aug 2026 against real
# samples. Length doubled from 4s to 8s on 15 Sep 2026 (Javier: "some are too
# short and the full exercise is not visible") — bytes double with it (median
# ~84 KB → ~165 KB, all 168 ≈ 35 MB). Every source video is ≥ 6.5s; shorter
# than 8.5s is taken whole (see build).
WIDTH = 360          # px on the long edge; cards render ~300px, so crisp on 2x screens
FPS = 12
SECONDS = 8
QUALITY = 50         # img2webp lossy quality
# Start a third of the way in: exercise clips open with the setup and someone
# walking into frame, and the actual reps are in the middle.
START_FRACTION = 0.35

force = "--force" in sys.argv

# Per-exercise start/length overrides, for clips where the default cut lands on
# the wrong moment. See data/preview_overrides.json.
OVERRIDES_PATH = ROOT / "data" / "preview_overrides.json"
OVERRIDES = (json.loads(OVERRIDES_PATH.read_text()).get("overrides", {})
             if OVERRIDES_PATH.exists() else {})


def duration(path):
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True).stdout.strip()
    return float(out) if out else 0.0


def build(src, dest, override=None):
    dur = duration(src)
    if dur <= 0:
        return False, "unreadable"
    length = float(override["length"]) if override and override.get("length") else SECONDS
    if override and override.get("start") is not None:
        # Trust the override, but never start so late that the clip runs out.
        start = max(0.0, min(float(override["start"]), max(0.0, dur - length)))
    else:
        # Short clips: take them whole rather than starting past the end.
        start = 0.0 if dur < length + 0.5 else min(dur * START_FRACTION, dur - length)

    # "crop": [x, y, w, h] as fractions of the frame, for a clip whose subject
    # is off-centre beside text (every tile centre-crops, so the text showed).
    crop = ""
    if override and override.get("crop"):
        x, y, w, h = (float(v) for v in override["crop"])
        crop = f"crop=iw*{w}:ih*{h}:iw*{x}:ih*{y},"

    # Frames are transient and numerous — keep them out of the synced Drive folder.
    with tempfile.TemporaryDirectory(prefix="preview-frames-") as tmp:
        tmp = pathlib.Path(tmp)
        subprocess.run(
            [FFMPEG, "-v", "error", "-ss", f"{start:.2f}", "-t", str(length), "-i", str(src),
             "-vf", f"{crop}fps={FPS},scale=w={WIDTH}:h={WIDTH}"
                    ":force_original_aspect_ratio=decrease:flags=lanczos",
             "-an", str(tmp / "f_%04d.png")],
            check=True)
        frames = sorted(str(p) for p in tmp.glob("*.png"))
        if not frames:
            return False, "no frames"
        subprocess.run(
            [IMG2WEBP, "-loop", "0", "-min_size", "-kmin", "0", "-kmax", "0",
             "-lossy", "-q", str(QUALITY), "-m", "6", "-d", str(int(1000 / FPS))]
            + frames + ["-o", str(dest)],
            check=True, capture_output=True)
    return True, None


def main():
    for tool in (FFMPEG, FFPROBE, IMG2WEBP):
        if not pathlib.Path(tool).exists():
            sys.exit(f"missing tool: {tool}")

    PREVIEWS.mkdir(exist_ok=True)
    sources = sorted(VIDEOS.glob("*.mp4"))
    if not sources:
        sys.exit("no videos found — run scripts/download_videos.sh first")

    todo = []
    skipped = 0
    for src in sources:
        dest = PREVIEWS / (src.stem + ".webp")
        override = OVERRIDES.get(src.stem)
        # An overridden clip is always re-cut, so editing a start time in
        # preview_overrides.json is enough — no need to remember --force.
        if (dest.exists() and not force and not override
                and dest.stat().st_mtime >= src.stat().st_mtime):
            skipped += 1
        else:
            todo.append((src, dest, override))

    # Each clip is an independent ffmpeg + img2webp run, and img2webp at -m 6 is
    # CPU-bound, so this scales almost linearly with cores. Serially it was ~20s
    # per clip — about an hour for the full set.
    workers = max(1, min(8, (os.cpu_count() or 4) - 2))
    made = 0
    failures = []
    done = 0
    lock = threading.Lock()

    def work(job):
        src, dest, override = job
        try:
            return src, build(src, dest, override)
        except subprocess.CalledProcessError as exc:
            return src, (False, f"{exc.cmd[0].rsplit('/', 1)[-1]} failed")

    if todo:
        print(f"  building {len(todo)} previews on {workers} workers "
              f"({skipped} already current)", flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for src, (ok, why) in pool.map(work, todo):
            with lock:
                done += 1
                if ok:
                    made += 1
                else:
                    failures.append(f"{src.name}: {why}")
                if done % 20 == 0 or done == len(todo):
                    print(f"  {done}/{len(todo)} built", flush=True)

    total = sum(p.stat().st_size for p in PREVIEWS.glob("*.webp"))
    count = len(list(PREVIEWS.glob("*.webp")))
    print(f"previews: {count} files, {total / 1024 / 1024:.1f} MB "
          f"(avg {total / max(count, 1) / 1024:.0f} KB) — {made} built, {skipped} already current")
    if made:
        print("  now run scripts/build_freeco.py (refresh.sh does): the app asks for each preview by its version")
    if failures:
        print("  !! failed:")
        for f in failures:
            print(f"       {f}")
        sys.exit(1)


if __name__ == "__main__":
    main()
