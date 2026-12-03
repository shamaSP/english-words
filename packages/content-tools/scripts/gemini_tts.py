#!/usr/bin/env python3
"""Синтез аудіо через Gemini API TTS (Google AI Studio, безкоштовний ключ без картки — рішення власника 10.11.2026).

Dictionary Data Spec v1.0 §7, §9 крок 7, §11 (ідемпотентність), §16 (дедуплікація за хешем).
Ключ — лише зі змінної середовища GEMINI_API_KEY (GitHub secret). Ключ і тіла відповідей не логуються.

Слова йдуть пакетами: одна відповідь моделі = кілька слів із довгими паузами, які потім ріжуться за тишею.
Так 370 кліпів вміщуються у квоту безкоштовного рівня. Якщо кількість сегментів не збігається з кількістю слів,
пакет повторюється по одному слову.

Кожен кліп: обрізання тиші → нормалізація гучності → пауза --pad-ms на початку й у кінці → mono MP3.

  # пробний набір (sample): <out>/<voice>/<locale>/<lemma>[.nostress].mp3 + index.json
  python3 gemini_tts.py --plan batch-001.tts-plan.json --stress uk-stress.json --out /tmp/tts --sample
  # усе (план уже з наголосами): <media-root>/<object_key> + масив TtsResult у --results
  python3 gemini_tts.py --plan ... --stress ... --voices Sulafat --media-root content/assets \
      --results batch-001.tts-results.json
Залежності оператора: numpy, ffmpeg.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_MODEL = "gemini-3.1-flash-tts-preview"
SAMPLE = [
    "apple", "banana", "butterfly", "elephant", "grandmother", "knee", "airport", "motorbike",
    "strawberry", "helicopter", "chocolate", "sweater", "football", "carrot", "family",
]

PROMPT = {
    "en-GB": (
        "Read the following English words aloud, one by one, in a clear, warm and natural British English "
        "voice, like a friendly teacher speaking to a young child. Say each word exactly once, as a complete "
        "word on its own with a gentle falling intonation, then stay silent for two seconds before the next "
        "word. Do not say anything else.\n\n"
    ),
    "en-US": (
        "Read the following English words aloud, one by one, in a clear, warm and natural American English "
        "voice, like a friendly teacher speaking to a young child. Say each word exactly once, as a complete "
        "word on its own with a gentle falling intonation, then stay silent for two seconds before the next "
        "word. Do not say anything else.\n\n"
    ),
    "uk-UA": (
        "Прочитай уголос українські слова, по одному, чистою літературною українською вимовою, тепло й "
        "спокійно, як привітна вчителька для маленької дитини. Знак над голосною позначає наголос — наголошуй "
        "саме цей склад. Кожне слово скажи один раз, повністю, зі спадною інтонацією, а потім помовчи дві "
        "секунди перед наступним. Більше нічого не кажи.\n\n"
    ),
}


MAX_REQUESTS: int | None = None  # жорсткий ліміт запитів на один запуск (D-??: платний рівень із лімітами)
REQUESTS_MADE = 0
RAW_DIR: Path | None = None  # сирі відповіді моделі (для повторного нарізання без API)


class QuotaExhausted(RuntimeError):
    pass


def lemma(item_key: str) -> str:
    return item_key.split(":")[-1].split(".")[0]


def call_api(model: str, voice: str, text: str, key: str, retries: int = 8) -> tuple[bytes, int]:
    global REQUESTS_MADE
    if MAX_REQUESTS is not None and REQUESTS_MADE >= MAX_REQUESTS:
        raise QuotaExhausted(f"досягнуто ліміт запуску --max-requests {MAX_REQUESTS}")
    REQUESTS_MADE += 1
    body = json.dumps({
        "contents": [{"parts": [{"text": text}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
        },
    }).encode()
    for attempt in range(retries):
        req = urllib.request.Request(
            API.format(model=model), data=body, method="POST",
            headers={"Content-Type": "application/json", "x-goog-api-key": key},
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                data = json.load(r)
            parts = data["candidates"][0]["content"]["parts"]
            inline = next(p["inlineData"] for p in parts if "inlineData" in p)
            rate = int(re.search(r"rate=(\d+)", inline.get("mimeType", "")).group(1)) if "rate=" in inline.get("mimeType", "") else 24000
            return base64.b64decode(inline["data"]), rate
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            if e.code == 429 and "spending cap" in msg:
                raise QuotaExhausted("досягнуто місячну стелю витрат проєкту (AI Studio → Spend)") from None
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                m = re.search(r'"retryDelay":\s*"(\d+)', msg)
                wait = int(m.group(1)) + 2 if m else min(10 * 2 ** attempt, 300)
                if wait > 600:
                    raise QuotaExhausted(f"денну квоту вичерпано, повтор можливий через ~{wait // 3600} год")
                print(f"  HTTP {e.code}, повтор через {wait} с", file=sys.stderr)
                time.sleep(wait)
                continue
            status = re.search(r'"status":\s*"([A-Z_]+)"', msg)
            detail = re.search(r'"message":\s*"([^"]{0,300})', msg)
            raise RuntimeError(
                f"Gemini API HTTP {e.code} {status.group(1) if status else ''}: {detail.group(1) if detail else ''}"
            ) from None
        except (KeyError, IndexError, StopIteration):
            if attempt < retries - 1:
                time.sleep(5)
                continue
            raise RuntimeError("Gemini API: відповідь без аудіо") from None
    raise RuntimeError("Gemini API: вичерпано повтори")


def _energy(pcm: bytes, rate: int):
    import numpy as np  # type: ignore

    a = np.frombuffer(pcm, dtype=np.int16).astype(float)
    win = rate // 100
    n = len(a) // win
    return np.sqrt((a[: n * win].reshape(n, win) ** 2).mean(axis=1)) if n else np.zeros(0)


def segments(pcm: bytes, rate: int, expected: int | None = None):
    """Межі слів (мс). Ядра слів — вікна 10 мс з енергією > 4 % піку; N−1 найбільших пауз між ядрами — межі слів.
    Кожне слово вирізається між серединами сусідніх пауз і лише потім обрізається за НИЗЬКИМ порогом
    (тихі приголосні на початку й у кінці — s, t, k, p, f — лишаються; вимога власника 10.11.2026)."""
    e = _energy(pcm, rate)
    if e.size == 0 or e.max() == 0:
        return []
    on = e > 0.04 * e.max()
    # ядра: паузи < 700 мс усередині слова (зімкнені приголосні, «rock-et») не розривають слово;
    # між словами модель робить 2–5 с тиші
    cores, start, last = [], None, None
    for i, v in enumerate(on):
        if not v:
            continue
        if start is None:
            start = i
        elif i - last > 70:
            cores.append([start, last + 1])
            start = i
        last = i
    if start is not None:
        cores.append([start, last + 1])
    cores = [c for c in cores if c[1] - c[0] >= 6]  # клацання < 60 мс
    # кількість НЕ підганяється під очікувану: якщо модель пропустила чи додала слово, пакет невдалий
    # (10.11: підгонка зсунула пакет pen…sausage на одне слово)
    if expected is not None and len(cores) != expected:
        return []
    # вікно слова: від середини попередньої паузи до середини наступної
    floor = max(float(sorted(e)[len(e) // 10]) * 3, 0.004 * float(e.max()))
    out = []
    for k, (c0, c1) in enumerate(cores):
        lo = 0 if k == 0 else (cores[k - 1][1] + c0) // 2
        hi = len(e) if k == len(cores) - 1 else (c1 + cores[k + 1][0]) // 2
        s0, s1 = c0, c1
        while s0 > lo and e[s0 - 1] > floor:
            s0 -= 1
        while s1 < hi and e[s1] > floor:
            s1 += 1
        # запас: 80 мс до і 180 мс після (згасання), але не за межі вікна слова
        out.append((max(lo, s0 - 8) * 10, min(hi, s1 + 18) * 10))
    return out


def encode(pcm: bytes, rate: int, seg, out: Path, pad_ms: int, kbps: int) -> dict:
    s, e = seg
    pad = bytes(2 * (pad_ms * rate // 1000))
    chunk = pad + pcm[(s * rate // 1000) * 2:(e * rate // 1000) * 2] + pad
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".raw") as raw:
        raw.write(chunk)
        raw.flush()
        af = f"loudnorm=I=-18:TP=-2:LRA=7,aresample={rate}"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", raw.name,
             "-af", af, "-ac", "1", "-codec:a", "libmp3lame", "-b:a", f"{kbps}k", str(out)],
            check=True,
        )
    data = out.read_bytes()
    dur = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "speech_ms": seg[1] - seg[0],
            "duration_ms": round(float(dur) * 1000)}


def synth_group(model, voice, locale, texts, key, batch, interval):
    """Повертає список (pcm, rate, seg) для кожного тексту або None для невдалих (без поштучних повторів —
    квота безкоштовного рівня рахує запити, а не слова)."""
    out = [None] * len(texts)
    for i in range(0, len(texts), batch):
        part = texts[i:i + batch]
        # одне слово модель часто «договорює» вигаданими словами; тому просимо його двічі й беремо перше
        sent = part * 2 if len(part) == 1 else part
        try:
            pcm, rate = call_api(model, voice, PROMPT[locale] + "\n".join(sent), key)
            if RAW_DIR:
                RAW_DIR.mkdir(parents=True, exist_ok=True)
                tag = hashlib.sha256("\n".join(part).encode()).hexdigest()[:12]
                (RAW_DIR / f"{locale}-{voice}-{tag}.pcm").write_bytes(pcm)
                (RAW_DIR / f"{locale}-{voice}-{tag}.json").write_text(
                    json.dumps({"rate": rate, "texts": sent}, ensure_ascii=False))
        except QuotaExhausted as e:
            print(f"  {locale}/{voice}: {e}", file=sys.stderr)
            return out
        except RuntimeError as e:
            # пакет невдалий (напр. 400 від моделі) — решта пакетів іде далі
            print(f"  {locale}/{voice}: пакет {i // batch + 1}: {e}", file=sys.stderr)
            time.sleep(interval)
            continue
        time.sleep(interval)
        segs = segments(pcm, rate, expected=len(sent))[: len(part)]
        if len(segs) != len(part):
            print(f"  {locale}/{voice}: пакет {i // batch + 1}: кількість слів не збіглася — пакет повториться", file=sys.stderr)
            continue
        for j, sg in enumerate(segs):
            out[i + j] = (pcm, rate, sg)
    return out


def recut(a) -> int:
    """Перенарізати сирі відповіді (`--raw-dir` попередніх прогонів) і оновити results — без запитів до API."""
    jobs = json.loads(Path(a.plan).read_text())
    by_text = {(j["locale"], j["input_text"]): j for j in jobs}
    root, res_path = Path(a.media_root), Path(a.results)
    results = {r["text_hash"]: r for r in json.loads(res_path.read_text())} if res_path.exists() else {}
    done = bad = 0
    for meta_path in sorted(Path(a.recut).glob("*.json")):
        meta = json.loads(meta_path.read_text())
        locale = meta_path.name.split("-Sulafat")[0] if "-Sulafat" in meta_path.name else meta_path.name[:5]
        pcm = meta_path.with_suffix(".pcm").read_bytes()
        segs = segments(pcm, meta["rate"], expected=len(meta["texts"]))
        if len(segs) != len(meta["texts"]):
            print(f"  {meta_path.name}: кількість слів не збіглася", file=sys.stderr)
            bad += len(meta["texts"])
            continue
        for t, sg in zip(meta["texts"], segs):
            j = by_text.get((locale, t))
            if not j:
                continue
            enc = encode(pcm, meta["rate"], sg, root / j["object_key"], a.pad_ms, a.kbps)
            results[j["text_hash"]] = {"text_hash": j["text_hash"], "object_key": j["object_key"],
                                       "sha256": enc["sha256"], "bytes": enc["bytes"],
                                       "duration_ms": enc["duration_ms"], "speech_span_ms": enc["speech_ms"],
                                       "speech_segments": 1, "status": "generated"}
            done += 1
    out = sorted(results.values(), key=lambda r: r["object_key"])
    res_path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"recut": done, "failed_words": bad}))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--plan", required=True)
    ap.add_argument("--stress", required=True)
    ap.add_argument("--model", default=os.environ.get("GEMINI_TTS_MODEL", DEFAULT_MODEL))
    ap.add_argument("--voices", default="Kore", help="через кому; для --sample можна кілька")
    ap.add_argument("--sample", action="store_true")
    ap.add_argument("--out", help="тека для --sample")
    ap.add_argument("--media-root")
    ap.add_argument("--results")
    ap.add_argument("--batch", type=int, default=25)
    ap.add_argument("--interval", type=float, default=22.0, help="пауза між запитами, с (free tier ≈ 3 RPM)")
    ap.add_argument("--pad-ms", type=int, default=400)
    ap.add_argument("--kbps", type=int, default=64)
    ap.add_argument("--raw-dir", help="куди зберігати сирі відповіді моделі")
    ap.add_argument("--max-requests", type=int, default=40,
                    help="не більше стількох запитів до API за запуск (захист бюджету; 0 — без ліміту)")
    ap.add_argument("--recut", help="перенарізати збережені сирі відповіді з цієї теки (без API)")
    a = ap.parse_args()
    global RAW_DIR, MAX_REQUESTS
    RAW_DIR = Path(a.raw_dir) if a.raw_dir else None
    MAX_REQUESTS = a.max_requests or None
    if a.recut:
        return recut(a)
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        print("GEMINI_API_KEY не задано", file=sys.stderr)
        return 2
    jobs = json.loads(Path(a.plan).read_text())
    stress = json.loads(Path(a.stress).read_text())["words"]
    voices = [v.strip() for v in a.voices.split(",") if v.strip()]

    if a.sample:
        out = Path(a.out)
        index = []
        for voice in voices:
            for locale in ("en-GB", "uk-UA"):
                picked = [j for j in jobs if j["locale"] == locale and lemma(j["item_keys"][0]) in SAMPLE]
                picked.sort(key=lambda j: SAMPLE.index(lemma(j["item_keys"][0])))
                variants = [("", True)] + ([(".nostress", False)] if locale == "uk-UA" else [])
                for suffix, use_stress in variants:
                    texts = [stress.get(j["input_text"], j["input_text"]) if use_stress else j["input_text"]
                             for j in picked]
                    clips = synth_group(a.model, voice, locale, texts, key, a.batch, a.interval)
                    for j, t, c in zip(picked, texts, clips):
                        rec = {"voice": voice, "locale": locale, "lemma": lemma(j["item_keys"][0]), "text": t,
                               "variant": suffix.strip(".") or "default"}
                        if c is None:
                            rec["status"] = "failed"
                        else:
                            f = out / voice / locale / f"{rec['lemma']}{suffix}.mp3"
                            rec.update(encode(*c, f, a.pad_ms, a.kbps), file=str(f.relative_to(out)), status="ok")
                        index.append(rec)
        out.mkdir(parents=True, exist_ok=True)
        (out / "index.json").write_text(json.dumps(
            {"model": a.model, "pad_ms": a.pad_ms, "clips": index}, ensure_ascii=False, indent=2))
        bad = sum(r["status"] != "ok" for r in index)
        print(json.dumps({"clips": len(index), "failed": bad, "model": a.model}))
        return 1 if bad else 0

    # повний прогін: план уже містить наголоси (tts.ts + uk-stress.json); ідемпотентно за text_hash + sha256
    root = Path(a.media_root)
    res_path = Path(a.results)
    prev = {r["text_hash"]: r for r in json.loads(res_path.read_text())} if res_path.exists() else {}
    voice = voices[0]
    results = []

    def save():
        results.sort(key=lambda r: r["object_key"])
        res_path.write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")

    for locale in ("en-GB", "en-US", "uk-UA"):
        todo = []
        for j in jobs:
            if j["locale"] != locale:
                continue
            f = root / j["object_key"]
            p = prev.get(j["text_hash"])
            if p and p.get("status") == "generated" and f.exists() and hashlib.sha256(f.read_bytes()).hexdigest() == p["sha256"]:
                results.append(p)
            else:
                todo.append(j)
        texts = [j["input_text"] for j in todo]
        clips = synth_group(a.model, voice, locale, texts, key, a.batch, a.interval) if todo else []
        for j, c in zip(todo, clips):
            r = {"text_hash": j["text_hash"], "object_key": j["object_key"]}
            if c is None:
                r.update(sha256="", bytes=0, duration_ms=0, status="failed", error="not generated")
            else:
                enc = encode(*c, root / j["object_key"], a.pad_ms, a.kbps)
                r.update(sha256=enc["sha256"], bytes=enc["bytes"], duration_ms=enc["duration_ms"],
                         speech_span_ms=enc["speech_ms"], speech_segments=1, status="generated")
            results.append(r)
        save()
    bad = sum(r["status"] == "failed" for r in results)
    print(json.dumps({"results": len(results), "generated": len(results) - bad, "failed": bad}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
