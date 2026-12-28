"""See and hear one reel: distinct frames, measured colour palettes, and an accurate transcript.

    python kb/perceive.py <reel_dir> --models <models_dir>

Reads <reel_dir>/video.mp4 and writes:
  frames/NN_tSS.S.jpg   distinct frames (scene changes, near-duplicates dropped), with timestamp in the name
  palette.json          dominant colours per frame and overall, as hex with share of pixels
  transcript.txt        "[mm:ss–mm:ss] text" lines from whisper.cpp large-v3-turbo with voice detection

For photo and carousel posts (<reel_dir>/images/ instead of a video) it writes:
  frames/NN_slide.jpg   each slide, resized
  palette.json          as above, per slide
  ocr.txt               the text on each slide, read on this machine (Apple Vision on macOS, Windows OCR on Windows)

With RS_OCR_FRAMES=1 (free mode, where a text-only model writes the entry) video frames get ocr.txt too.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops, ImageStat

MAX_FRAMES = 28


def sh(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True, errors="replace").stdout


def duration(video):
    return float(sh("ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video).strip())


def candidate_frames(video, tmp, dur):
    """One frame every 0.5 s (short reels change fast); we then keep only visually distinct ones."""
    step = 0.5 if dur <= 90 else 1.0
    sh("ffmpeg", "-v", "error", "-i", video, "-vf", f"fps=1/{step},scale=-2:960", "-q:v", "3",
       os.path.join(tmp, "c_%05d.jpg"))
    files = sorted(f for f in os.listdir(tmp) if f.startswith("c_"))
    return [(os.path.join(tmp, f), i * step) for i, f in enumerate(files)]


def difference(a, b):
    small = (48, 85)
    da = Image.open(a).convert("L").resize(small)
    db = Image.open(b).convert("L").resize(small)
    return sum(ImageStat.Stat(ImageChops.difference(da, db)).mean) / 255


def pick_distinct(cands):
    kept = []
    for path, t in cands:
        if not kept or difference(kept[-1][0], path) > 0.06:
            kept.append((path, t))
    # Too many: keep the most different ones, evenly spread.
    if len(kept) > MAX_FRAMES:
        stride = len(kept) / MAX_FRAMES
        kept = [kept[int(i * stride)] for i in range(MAX_FRAMES)]
    return kept


def palette(path, n=6):
    img = Image.open(path).convert("RGB")
    img.thumbnail((200, 200))
    q = img.quantize(colors=n, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette()
    counts = sorted(q.getcolors(), reverse=True)
    total = sum(c for c, _ in counts)
    return [{"hex": "#%02x%02x%02x" % tuple(pal[i * 3:i * 3 + 3]), "share": round(c / total, 3)} for c, i in counts]


def mmss(s):
    return f"{int(s // 60):02d}:{int(s % 60):02d}"


def has_audio(video):
    return bool(sh("ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", video).strip())


def transcribe(video, models, work):
    if not has_audio(video):
        return "(no audio track)"
    wav = os.path.join(work, "audio16k.wav")
    sh("ffmpeg", "-y", "-v", "error", "-i", video, "-vn", "-ar", "16000", "-ac", "1", wav)
    model = os.path.join(models, "ggml-large-v3-turbo.bin")
    vad = os.path.join(models, "ggml-silero-v5.1.2.bin")
    out = os.path.join(work, "whisper")
    # -mc 0: no carried-over context, which is what makes small models loop on one line.
    args = ["whisper-cli", "-m", model, "-f", wav, "-l", "auto", "-mc", "0", "-sns", "-osrt", "-of", out]
    if os.path.exists(vad):
        args += ["--vad", "-vm", vad]
    sh(*args)
    os.remove(wav)
    srt = open(out + ".srt", encoding="utf-8", errors="replace").read()
    os.remove(out + ".srt")
    lines = []
    for block in re.split(r"\n\s*\n", srt.strip()):
        rows = block.strip().split("\n")
        idx = next((i for i, r in enumerate(rows) if "-->" in r), None)
        if idx is None:
            continue
        a, b = [x.strip() for x in rows[idx].split("-->")]
        sec = lambda t: (lambda h, m, s: int(h) * 3600 + int(m) * 60 + float(s.replace(",", ".")))(*t.split(":"))
        text = " ".join(rows[idx + 1:]).strip()
        if text:
            lines.append(f"[{mmss(sec(a))}–{mmss(sec(b))}] {text}")
    return "\n".join(lines)


def ocr(path):
    """On-device text recognition: Apple Vision on macOS (ocrmac), the built-in Windows OCR on Windows (winocr).
    Returns '' where unavailable (Linux, or no OCR language installed)."""
    if sys.platform == "win32":
        return ocr_windows(path)
    try:
        from ocrmac import ocrmac
        rows = ocrmac.OCR(path, recognition_level="accurate").recognize()
    except Exception:
        return ""
    # rows: (text, confidence, (x, y, w, h)) with y from the bottom; read top to bottom.
    rows = sorted(rows, key=lambda r: (-round(r[2][1], 2), r[2][0]))
    return "\n".join(r[0] for r in rows if r[1] >= 0.3)


def ocr_windows(path):
    """Windows.Media.Ocr through winocr, in the languages of the Windows user (English as a fallback)."""
    try:
        import winocr
        img = Image.open(path).convert("RGB")
        langs = [l for l in os.environ.get("OCR_LANGS", "").split(",") if l] or ["en"]
        for lang in langs:
            try:
                res = winocr.recognize_pil_sync(img, lang)
            except Exception:
                continue
            lines = [ln.get("text", "") for ln in res.get("lines", [])] if isinstance(res, dict) else []
            if lines:
                return "\n".join(lines)
        return ""
    except Exception:
        return ""


def perceive_images(reel_dir):
    src = os.path.join(reel_dir, "images")
    frames_dir = os.path.join(reel_dir, "frames")
    shutil.rmtree(frames_dir, ignore_errors=True)
    os.makedirs(frames_dir)
    # Video slides in a carousel: one still from the middle stands in for the clip.
    for f in sorted(os.listdir(src)):
        if f.lower().endswith((".mp4", ".mov", ".webm")):
            v = os.path.join(src, f)
            try:
                sh("ffmpeg", "-y", "-v", "error", "-ss", str(duration(v) / 2), "-i", v, "-frames:v", "1",
                   os.path.join(src, os.path.splitext(f)[0] + ".jpg"))
            except Exception:
                pass
            os.remove(v)
    files = sorted(f for f in os.listdir(src) if f.lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".heic")))
    per_frame, texts = [], []
    for i, f in enumerate(files):
        name = f"{i:02d}_slide.jpg"
        out = os.path.join(frames_dir, name)
        img = Image.open(os.path.join(src, f)).convert("RGB")
        img.thumbnail((1280, 1280))
        img.save(out, quality=88)
        per_frame.append({"frame": name, "colors": palette(out)})
        texts.append(f"--- {name} ---\n{ocr(out)}")
    overall = {}
    for fr in per_frame:
        for c in fr["colors"]:
            overall[c["hex"]] = overall.get(c["hex"], 0) + c["share"]
    top = sorted(overall.items(), key=lambda kv: -kv[1])[:10]
    json.dump({"overall": [h for h, _ in top], "frames": per_frame},
              open(os.path.join(reel_dir, "palette.json"), "w"), indent=1)
    open(os.path.join(reel_dir, "ocr.txt"), "w").write("\n\n".join(texts) + "\n")
    open(os.path.join(reel_dir, "transcript.txt"), "w").write("(photo or carousel post: no audio)\n")
    print(f"{os.path.basename(reel_dir)}: {len(files)} slides")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("reel_dir")
    ap.add_argument("--models", required=True)
    a = ap.parse_args()
    if os.path.isdir(os.path.join(a.reel_dir, "images")):
        return perceive_images(a.reel_dir)
    video = os.path.join(a.reel_dir, "video.mp4")
    dur = duration(video)

    frames_dir = os.path.join(a.reel_dir, "frames")
    shutil.rmtree(frames_dir, ignore_errors=True)
    os.makedirs(frames_dir)
    tmp = tempfile.mkdtemp(prefix="reelkb-")
    try:
        kept = pick_distinct(candidate_frames(video, tmp, dur))
        per_frame = []
        for i, (path, t) in enumerate(kept):
            name = f"{i:02d}_t{t:05.1f}.jpg"
            shutil.copy(path, os.path.join(frames_dir, name))
            per_frame.append({"frame": name, "time": mmss(t), "colors": palette(path)})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # Overall palette: colours weighted by how much of the screen they cover across frames.
    overall = {}
    for f in per_frame:
        for c in f["colors"]:
            overall[c["hex"]] = overall.get(c["hex"], 0) + c["share"]
    top = sorted(overall.items(), key=lambda kv: -kv[1])[:10]
    json.dump({"overall": [h for h, _ in top], "frames": per_frame},
              open(os.path.join(a.reel_dir, "palette.json"), "w"), indent=1)

    if os.environ.get("RS_OCR_FRAMES") == "1":
        texts = []
        for f in per_frame:
            t = ocr(os.path.join(frames_dir, f["frame"])).strip()
            if t:
                texts.append(f"--- {f['frame']} ---\n{t}")
        open(os.path.join(a.reel_dir, "ocr.txt"), "w").write("\n\n".join(texts) + "\n")

    text = transcribe(video, a.models, a.reel_dir)
    open(os.path.join(a.reel_dir, "transcript.txt"), "w").write(text + "\n")
    print(f"{os.path.basename(a.reel_dir)}: {dur:.0f}s, {len(per_frame)} frames, {len(text.splitlines())} transcript lines")


if __name__ == "__main__":
    main()
