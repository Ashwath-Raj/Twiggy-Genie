"""Real microphone-stream integration with synthetic speech and local ASR/TTS."""
import json
import os
import tempfile
import time
import wave
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

base = os.environ.get("BASE_URL", "http://127.0.0.1:3000")

def post(path, body, token=""):
    request = Request(base + "/api/" + path, data=json.dumps(body).encode(),
                      headers={"Content-Type":"application/json","Authorization":"Bearer " + token})
    return urlopen(request, timeout=30).read()

token = json.loads(post("eval/token", {"city":"Bengaluru","diet":"nonveg","budget":1000,"allergens":[]}))["token"]
with tempfile.TemporaryDirectory() as directory:
    clip = Path(directory) / "request.wav"
    clip.write_bytes(post("voice/speak", {"text":"Please show me a chocolate brownie.","lang":"en-IN"}, token))
    # Chromium's fake capture device loops. Pad the audio so one click records a complete phrase.
    with wave.open(str(clip), "rb") as source:
        params = source.getparams()
        data = source.readframes(source.getnframes())
    with wave.open(str(clip), "wb") as target:
        target.setparams(params)
        target.writeframes(bytes(params.framerate * params.sampwidth // 2) + data + bytes(params.framerate * params.sampwidth * 2))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",
            "--use-file-for-fake-audio-capture="+str(clip),"--autoplay-policy=no-user-gesture-required"])
        ctx=browser.new_context(permissions=["microphone"],viewport={"width":1280,"height":900})
        page=ctx.new_page()
        page.goto(base)
        page.get_by_role("button",name="Chat",exact=True).click()
        page.get_by_label("Spoken input language").select_option("hi-IN")
        page.get_by_label("Spoken input language").select_option("en-IN")
        page.get_by_label("Spoken replies").click()
        page.get_by_label("Voice input",exact=True).click()
        # Wait for capture rather than simulating a speech-recognition callback.
        time.sleep(len(data)/(params.framerate*params.sampwidth)+1)
        page.get_by_label("Stop recording",exact=True).click()
        import re
        expect(page.get_by_label("Message Genie")).to_have_value(re.compile("brown",re.I),timeout=60000)
        assert page.locator(".bubble").count()==0, "A transcript must remain an editable draft."
        with page.expect_response(lambda r:"/api/voice/speak" in r.url and r.ok,timeout=60000) as spoken:
            page.get_by_label("Send to Genie").click()
        assert spoken.value.body()[:4]==b"RIFF"
        expect(page.locator(".answer .dish").first).to_be_visible(timeout=30000)
        page.get_by_label("Spoken replies").click()
        expect(page.get_by_label("Spoken replies")).to_have_attribute("aria-pressed","false")
        page.get_by_label("Spoken replies").click()
        page.locator(".answer .dish .add").first.click()
        page.get_by_role("button",name="Cart, 1 items",exact=True).click()
        with page.expect_response(lambda r:"/api/voice/speak" in r.url and "Review your cart." in (r.request.post_data or "") and r.ok,timeout=90000) as review:
            page.get_by_role("dialog",name="Your cart").get_by_role("button",name="Review order").click()
        assert review.value.body()[:4]==b"RIFF"
        utterance=json.loads(review.value.request.post_data)["text"]
        assert re.search(r"Total \d+ rupees",utterance) and "brownie" in utterance.lower()
        assert page.locator(".tracker").count()==0
        page.get_by_role("button",name="Confirm order").click()
        expect(page.locator(".tracker").last).to_contain_text("placed")
        browser.close()
        print("PASS synthesized request → Chromium microphone → local Whisper → editable transcript → catalogue results → spoken WAV reply and interruption → spoken itemized preview → explicit confirmation")
