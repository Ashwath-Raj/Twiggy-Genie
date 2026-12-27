#!/usr/bin/env python3
"""Exercise the existing speech executable boundary with the installed Flite 2.2.

English only. The CMU US SLT voice uses its native accent and cadence. No
fallback to eSpeak on unsupported inputs. This is a qualification executable,
not included in the default application image.
"""

import sys
from ctypes import CDLL, c_char_p, c_float, c_int, c_void_p
from pathlib import Path
from tempfile import TemporaryDirectory


def main():
    if sys.argv[1:] != ["--stdin", "--stdout", "-v", "en-in", "-s", "160"]:
        raise SystemExit(2)
    text = sys.stdin.buffer.read(6001)
    if not text or b"\0" in text or len(text) > 6000:
        raise SystemExit(2)
    api = CDLL("libflite.so.1")
    slt = CDLL("libflite_cmu_us_slt.so.1")
    api.flite_init.argtypes = []
    api.flite_init.restype = c_int
    api.flite_text_to_speech.argtypes = [c_char_p, c_void_p, c_char_p]
    api.flite_text_to_speech.restype = c_float
    slt.register_cmu_us_slt.argtypes = [c_char_p]
    slt.register_cmu_us_slt.restype = c_void_p
    slt.unregister_cmu_us_slt.argtypes = [c_void_p]
    slt.unregister_cmu_us_slt.restype = None
    api.flite_init()
    voice = slt.register_cmu_us_slt(None)
    if not voice:
        raise SystemExit(1)
    try:
        with TemporaryDirectory() as directory:
            destination = Path(directory, "output.wav")
            if api.flite_text_to_speech(text, voice, bytes(destination)) <= 0:
                raise SystemExit(1)
            sys.stdout.buffer.write(destination.read_bytes())
    finally:
        slt.unregister_cmu_us_slt(voice)


if __name__ == "__main__":
    main()
