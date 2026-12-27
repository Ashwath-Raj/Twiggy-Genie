"""Same synthetic PCM through two local Whisper models and both speech response formats."""

from array import array
from base64 import b64decode
from hashlib import sha256
from io import BytesIO
import json
import os
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from urllib.parse import urlsplit
import wave

base = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
assert urlsplit(base).hostname in ("localhost", "127.0.0.1", "::1")


def call(route, body=None, token=None, lang="en-IN", method=None, status=None):
    audio = isinstance(body, bytes)
    headers = {
        "Content-Type": "application/octet-stream" if audio else "application/json",
        "X-Speech-Language": lang,
    }
    if token:
        headers["Authorization"] = "Bearer " + token
    payload = body if audio or body is None else json.dumps(body).encode()
    req = Request(base + "/api/" + route, data=payload, headers=headers, method=method)
    try:
        with urlopen(req, timeout=15 if route.endswith("/stream") else 90) as response:
            raw = response.read()
            assert response.status == (status or 200), (route, response.status)
            return json.loads(raw) if response.headers.get_content_type() == "application/json" else raw
    except HTTPError as error:
        assert error.code == status, (route, error.code)
        return json.loads(error.read())["error"]["code"]


def pcm(audio):
    with wave.open(BytesIO(audio)) as wav:
        assert wav.getnchannels() == 1 and wav.getsampwidth() == 2
        rate = wav.getframerate()
        samples = array("h", wav.readframes(wav.getnframes()))
        assert len(samples) == wav.getnframes()
    result = array("h", (samples[i * rate // 16000] for i in range(len(samples) * 16000 // rate)))
    assert len(result) > 4000 and max(result) > 128
    return result.tobytes()


profile = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget": 500}
owner, peer = [call("eval/token", profile)["token"] for _ in range(2)]
phrase = {"text": "Please show me a chocolate brownie.", "lang": "en-IN"}
call("voice/speak", phrase, status=401)
audio = pcm(call("voice/speak", phrase, owner))
call("voice/transcribe", audio, status=401)
assert call("voice/transcribe", bytes(16000), owner, status=400) == "SILENCE"
assert call("voice/transcribe", audio + b"\0", owner, status=400) == "AUDIO"
for lang in ["en-IN", "auto"]:
    result = call("voice/transcribe", audio, owner, lang)
    assert result["language"] == lang and "brownie" in result["text"].lower(), result
    print("PASS same PCM", sha256(audio).hexdigest(), lang, result["text"], flush=True)

for lang, text in [("hi-IN", "मुझे मसाला डोसा दिखाओ"), ("en-IN", phrase["text"])]:
    clip = pcm(call("voice/speak", {"text": text, "lang": lang}, owner))
    if lang == "hi-IN":
        result = call("voice/transcribe", clip, owner, lang)
        assert result["script"] == "romanized" and "masala dosa" in result["text"].lower(), result
        bilingual = call("voice/transcribe", clip, owner, "auto")
        assert "masala dosa" in bilingual["text"].lower()
        assert bilingual["alternate"] != bilingual["text"]
        assert bilingual["alternate"].strip()
    session = call("voice/sessions", {"language": lang}, owner, status=201)
    path = "voice/sessions/" + session["id"]
    assert call(path, token=peer, status=404) == "VOICE_SESSION"
    parts = [clip[i : i + 32000] for i in range(0, len(clip), 32000)]
    for index, block in enumerate(parts):
        for _ in range(2):
            updated = call(path + "/chunks/" + str(index), block, owner, lang, "PUT")
            assert updated["count"] == index + 1
    assert call(path + "/finish", {"count": len(parts)}, peer, status=404) == "VOICE_SESSION"
    for _ in range(2):
        state = call(path + "/finish", {"count": len(parts)}, owner)
        assert state["count"] == len(parts)
    until = time.monotonic() + 90
    while state["state"] == "processing" and time.monotonic() < until:
        time.sleep(0.25)
        state = call(path, token=owner)
    assert state["state"] == "done"
    if lang == "hi-IN":
        assert state["transcript"]["text"] == result["text"]
    else:
        assert "brownie" in state["transcript"]["text"].lower()
    call(path, token=owner, method="DELETE")
    assert call(path, token=owner, status=404) == "VOICE_SESSION"
    message = " ".join([text] * 12)
    events = [
        json.loads(line)
        for line in call("voice/speak/stream", {"text": message, "lang": lang}, owner).splitlines()
    ]
    assert len(events) >= 3 and events[-1] == {"type": "done", "count": len(events) - 1}
    assert " ".join(e["text"] for e in events[:-1]) == message
    for index, entry in enumerate(events[:-1]):
        assert (
            entry["type"] == "segment" and entry["index"] == index and entry["mimeType"] == "audio/wav"
        )
        pcm(b64decode(entry["audioBase64"], validate=True))
    print(
        "PASS",
        lang,
        len(parts),
        "replayed chunks,",
        len(events) - 1,
        "complete stream segments",
        flush=True,
    )
for who in [owner, peer]:
    assert call("cart", token=who)["items"] == []
    assert call("orders", token=who) == []
print("PASS voice authentication, silence, format, ownership, cancellation and no transaction")
