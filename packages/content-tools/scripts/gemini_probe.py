#!/usr/bin/env python3
"""Перевірка рівня (Free / Paid) ключа GEMINI_API_KEY без браузера. Ключ і тіла відповідей не друкуються.

Робить 1 мінімальний текстовий запит до моделі без безкоштовного рівня і читає з відповіді лише:
HTTP-статус і, для 429, ідентифікатор квоти (у безкоштовного рівня він містить «FreeTier»).
"""
import json, os, re, sys, urllib.error, urllib.request

key = os.environ.get("GEMINI_API_KEY", "").strip()
if not key:
    print("GEMINI_API_KEY не задано"); sys.exit(2)

def ask(model):
    body = json.dumps({"contents": [{"parts": [{"text": "Say OK."}]}],
                       "generationConfig": {"maxOutputTokens": 5}}).encode()
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        data=body, method="POST", headers={"Content-Type": "application/json", "x-goog-api-key": key})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, ""
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")
        ids = sorted(set(re.findall(r'"quotaId":\s*"([^"]+)"', msg)))
        status = re.search(r'"status":\s*"([A-Z_]+)"', msg)
        return e.code, f"{status.group(1) if status else ''} {' '.join(ids)}".strip()

req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
                             headers={"x-goog-api-key": key})
with urllib.request.urlopen(req, timeout=60) as r:
    models = [m["name"].split("/", 1)[1] for m in json.load(r).get("models", [])
              if "generateContent" in m.get("supportedGenerationMethods", [])]
pro = [m for m in models if "pro" in m and "tts" not in m and "image" not in m and "vision" not in m]
print("моделі pro:", ", ".join(pro[:8]))
for model in pro[:3]:
    code, info = ask(model.strip())
    tier = "FREE" if "FreeTier" in info else ("PAID (запит пройшов)" if code == 200 else "невідомо")
    print(f"{model}: HTTP {code} {info} → {tier}")
