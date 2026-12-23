"""Exercise the Hindi/Hinglish speech route with a reproducible local audio fixture."""
from array import array
import io
import json
import os
from urllib.request import Request, urlopen
import wave

base = os.environ.get("BASE_URL", "http://127.0.0.1:3000")


def send(path, body, token="", content_type="application/json", **headers):
    request = Request(
        base + "/api/" + path, data=body,
        headers={**headers, "Content-Type": content_type, "Authorization": "Bearer " + token},
    )
    with urlopen(request, timeout=60) as response:
        return response.read()


profile = {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 1000}
token = json.loads(send("eval/token", json.dumps(profile).encode()))["token"]
speech = send("voice/speak", json.dumps({"text": "मुझे मसाला डोसा दिखाओ", "lang": "hi-IN"}).encode(), token)
with wave.open(io.BytesIO(speech)) as source:
    assert source.getnchannels() == 1 and source.getsampwidth() == 2
    rate = source.getframerate()
    samples = array("h", source.readframes(source.getnframes()))
pcm = array("h", (samples[i * rate // 16000] for i in range(len(samples) * 16000 // rate)))
result = json.loads(send("voice/transcribe", pcm.tobytes(), token,
                         content_type="application/octet-stream", **{"X-Speech-Language": "hi-IN"}))
assert result["script"] == "romanized" and "masala dosa" in result["text"].lower(), result
print("PASS Hindi synthetic speech → editable Romanized Hinglish transcript with Masala Dosa")
