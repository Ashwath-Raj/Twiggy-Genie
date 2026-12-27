"""Test two real speech engines across restarts using one isolated shopper.

Run from an installed candidate tree with local Whisper weights, eSpeak NG,
and the libflite1 English SLT voice. Only synthetic speech leaves the process.
"""

import json
import os
import shutil
import socket
import subprocess
import time
import wave
from array import array
from base64 import b64decode
from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


@contextmanager
def launch(directory, engine):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    env = {
        "PATH": os.environ["PATH"],
        "HOME": directory,
        "HOST": "127.0.0.1",
        "PORT": str(port),
        "ESPEAK_BIN": str(engine),
        "DB_PATH": str(Path(directory) / "test.sqlite"),
    }
    with subprocess.Popen(
        ["node", "server/main.ts"], env=env, stdout=subprocess.DEVNULL
    ) as process:
        try:
            until = time.monotonic() + 40
            while process.poll() is None and time.monotonic() < until:
                try:
                    with urlopen(base + "/ready", timeout=2) as response:
                        if json.load(response)["ready"]:
                            break
                except URLError:
                    time.sleep(0.15)
            else:
                raise RuntimeError("Test server startup failed")
            yield base
        finally:
            process.terminate()
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
                raise


def call(base, path, body=None, token=None, expected=200):
    raw = isinstance(body, bytes)
    headers = {"Content-Type": "application/octet-stream" if raw else "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = body if raw or body is None else json.dumps(body).encode()
    try:
        with urlopen(Request(base + "/api/" + path, data, headers), timeout=90) as response:
            assert response.status == expected
            if response.headers.get_content_type() == "application/json":
                return json.load(response)
            return response.read()
    except HTTPError as failure:
        assert failure.code == expected, (path, failure.code)
        return json.load(failure)["error"]["code"]


def decode(data):
    with wave.open(BytesIO(data)) as sound:
        assert sound.getnchannels() == 1 and sound.getsampwidth() == 2
        rate = sound.getframerate()
        samples = array("h", sound.readframes(sound.getnframes()))
        assert len(samples) == sound.getnframes() and max(samples) > 128
    return array(
        "h", (samples[i * rate // 16000] for i in range(len(samples) * 16000 // rate))
    ).tobytes()


def inspect(base, token, alternative):
    phrase = {"text": "Please show me a chocolate brownie.", "lang": "en-IN"}
    for route in ["voice/speak", "voice/speak/stream"]:
        call(base, route, phrase, expected=401)
    data = call(base, "voice/speak", phrase, token)
    pcm = decode(data)
    transcript = call(base, "voice/transcribe", pcm, token)
    assert "brownie" in transcript["text"].lower(), transcript["text"]
    message = dict(phrase, text=" ".join([phrase["text"]] * 10))
    events = [
        json.loads(line) for line in call(base, "voice/speak/stream", message, token).splitlines()
    ]
    assert len(events) >= 3 and events[-1] == {"type": "done", "count": len(events) - 1}
    assert " ".join(part["text"] for part in events[:-1]) == message["text"]
    for index, part in enumerate(events[:-1]):
        assert part["index"] == index and part["type"] == "segment"
        assert part["mimeType"] == "audio/wav" and decode(
            b64decode(part["audioBase64"], validate=True)
        )
    hindi = {"text": "मसाला डोसा दिखाओ।", "lang": "hi-IN"}
    if alternative:
        assert call(base, "voice/speak", hindi, token, 503) == "VOICE_SETUP"
        rejected = [
            json.loads(line) for line in call(base, "voice/speak/stream", hindi, token).splitlines()
        ]
        assert len(rejected) == 2 and rejected[0]["type"] == "error" and rejected[0]["index"] == 0
        assert rejected[-1] == {"type": "done", "count": 0}
    else:
        assert decode(call(base, "voice/speak", hindi, token))
    digest = sha256(pcm).hexdigest()
    print(
        "PASS",
        "Flite" if alternative else "eSpeak",
        digest,
        "brownie",
        len(events) - 1,
        "segments",
        flush=True,
    )
    return digest


def main():
    original = shutil.which("espeak-ng")
    assert original
    alternate = Path(__file__).resolve().with_name("flite.py")
    profile = {"city": "Bengaluru", "budget": 500, "diet": "veg", "allergens": ["peanut"]}
    hashes = []
    with TemporaryDirectory() as directory:
        for index, engine in enumerate([original, alternate, original]):
            with launch(directory, engine) as base:
                if not index:
                    token = call(base, "eval/token", profile)["token"]
                    initial = call(base, "profile", token=token)
                    assert all(initial[key] == value for key, value in profile.items())
                hashes.append(inspect(base, token, engine == alternate))
                assert call(base, "profile", token=token) == initial
                assert call(base, "cart", token=token)["items"] == []
                assert call(base, "orders", token=token) == []
    assert hashes[0] != hashes[1] and hashes[0] == hashes[2]
    print(
        "PASS two restarts, retained session, distinct PCM, Hindi refusal and recovery, no commerce writes"
    )


if __name__ == "__main__":
    main()
