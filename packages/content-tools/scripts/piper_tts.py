#!/usr/bin/env python3
"""Безкоштовна озвучка en-GB через Piper (Rhasspy) — власник 26.11.2026 20:57: «Безкоштовним тоді голосом.
Тільки англійські слова. І не забудь, дай мені протестити голос».

  --sample: кілька голосів × кілька слів → out/<voice>/<word>.mp3 (для вибору голосу власником);
  повний прогін: план `<batch>.tts-plan.json` (профіль tts-en-gb-piper-<voice>-v1) → mp3 у media-root
  + `<batch>.tts-results.json` у форматі gemini_tts.py (ідемпотентно за text_hash + sha256).
Обробка звуку як у gemini_tts.py: тиша обрізається, по 400 мс на початку й у кінці, loudnorm −18 LUFS, mp3 64 кбіт/с.
"""
import argparse
import hashlib
import json
import subprocess
import sys
import tempfile
import wave
from pathlib import Path


def load(model_dir: Path, voice: str):
    from piper import PiperVoice  # type: ignore

    return PiperVoice.load(str(model_dir / f"{voice}.onnx"))


def synth_wav(v, text: str, path: Path) -> None:
    with wave.open(str(path), "wb") as w:
        if hasattr(v, "synthesize_wav"):  # piper-tts ≥ 1.3
            v.synthesize_wav(text, w)
        else:  # piper-tts 1.2
            v.synthesize(text, w)


def encode(wav: Path, out: Path, pad_ms: int, kbps: int) -> dict:
    out.parent.mkdir(parents=True, exist_ok=True)
    trim = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.02"
    pad = pad_ms / 1000
    af = f"{trim},areverse,{trim},areverse,adelay={pad_ms}:all=1,apad=pad_dur={pad},loudnorm=I=-18:TP=-2:LRA=7"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(wav), "-af", af, "-ac", "1", "-ar", "22050",
                    "-codec:a", "libmp3lame", "-b:a", f"{kbps}k", str(out)], check=True)
    data = out.read_bytes()
    dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)],
                         check=True, capture_output=True, text=True).stdout.strip()
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "duration_ms": round(float(dur) * 1000)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir", required=True)
    ap.add_argument("--voices", required=True, help="через кому")
    ap.add_argument("--sample", action="store_true")
    ap.add_argument("--words", default="typography,layout,wireframe,saturation,business card,colleague,kerning,brochure")
    ap.add_argument("--out")
    ap.add_argument("--plan")
    ap.add_argument("--media-root")
    ap.add_argument("--results")
    ap.add_argument("--pad-ms", type=int, default=400)
    ap.add_argument("--kbps", type=int, default=64)
    a = ap.parse_args()
    model_dir = Path(a.model_dir)
    voices = [v.strip() for v in a.voices.split(",") if v.strip()]

    if a.sample:
        out = Path(a.out)
        index = []
        for voice in voices:
            v = load(model_dir, voice)
            for word in [w.strip() for w in a.words.split(",") if w.strip()]:
                with tempfile.TemporaryDirectory() as t:
                    wav = Path(t) / "x.wav"
                    synth_wav(v, word, wav)
                    f = out / voice / f"{word.replace(' ', '_')}.mp3"
                    index.append({"voice": voice, "text": word, "file": str(f.relative_to(out)),
                                  **encode(wav, f, a.pad_ms, a.kbps)})
        out.mkdir(parents=True, exist_ok=True)
        (out / "index.json").write_text(json.dumps({"clips": index}, ensure_ascii=False, indent=2))
        print(json.dumps({"clips": len(index), "voices": voices}))
        return 0

    voice = voices[0]
    jobs = [j for j in json.loads(Path(a.plan).read_text()) if j["locale"] == "en-GB"]
    if any(j["model"] != voice for j in jobs):
        print(f"plan was made for another voice than {voice}", file=sys.stderr)
        return 2
    root = Path(a.media_root)
    res_path = Path(a.results)
    prev = {r["text_hash"]: r for r in json.loads(res_path.read_text())} if res_path.exists() else {}
    v = load(model_dir, voice)
    results = []
    for j in jobs:
        f = root / j["object_key"]
        p = prev.get(j["text_hash"])
        if p and p.get("status") == "generated" and f.exists() and hashlib.sha256(f.read_bytes()).hexdigest() == p["sha256"]:
            results.append(p)
            continue
        r = {"text_hash": j["text_hash"], "object_key": j["object_key"]}
        try:
            with tempfile.TemporaryDirectory() as t:
                wav = Path(t) / "x.wav"
                synth_wav(v, j["input_text"], wav)
                enc = encode(wav, f, a.pad_ms, a.kbps)
            r.update(sha256=enc["sha256"], bytes=enc["bytes"], duration_ms=enc["duration_ms"], speech_segments=1,
                     status="generated")
        except Exception as e:  # noqa: BLE001 — фіксуємо й ідемо далі
            r.update(sha256="", bytes=0, duration_ms=0, status="failed", error=str(e)[:200])
        results.append(r)
    results.sort(key=lambda r: r["object_key"])
    res_path.write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
    bad = sum(r["status"] == "failed" for r in results)
    print(json.dumps({"results": len(results), "generated": len(results) - bad, "failed": bad}))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
