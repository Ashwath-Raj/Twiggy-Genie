"""Use recorded synthetic WAV input and the real packaged dual-decoder endpoint."""

import json
import os
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
import re
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
assert urlsplit(base).hostname in ("localhost", "127.0.0.1", "::1")


def post(route, body, token=""):
    req = Request(
        base + "/api/" + route,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
    )
    with urlopen(req, timeout=30) as resp:
        return resp.read()


token = json.loads(
    post("eval/token", {"city": "Bengaluru", "diet": "veg", "budget": 500, "allergens": ["peanut"]})
)["token"]
audio = post("voice/speak", {"text": "Please show me a chocolate brownie.", "lang": "en-IN"}, token)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 320, "height": 760})
    writes = []
    page.on(
        "request",
        lambda req: (
            writes.append(req.method)
            if urlsplit(req.url).path in ("/api/chat", "/api/orders", "/api/cart")
            and req.method == "POST"
            else None
        ),
    )
    try:
        page.goto(base)
        entry = page.get_by_role("button", name="Chat", exact=True)
        for width in (
            740,
            650,
            531,
            530,
            520,
            465,
            464,
            430,
            420,
            410,
            401,
            390,
            375,
            361,
            360,
            350,
            346,
            345,
            336,
            320,
        ):
            page.set_viewport_size({"width": width, "height": 760})
            expect(entry).to_be_visible()
            assert page.evaluate(
                "document.body.scrollWidth <= innerWidth && document.querySelector('nav').getBoundingClientRect().right <= innerWidth"
            ), width
        page.get_by_role("button", name="Chat", exact=True).click()
        page.get_by_label("Spoken input language").select_option("auto")
        message = page.get_by_label("Message Genie")
        with page.expect_response(
            lambda r: "/api/voice/transcribe" in r.url and r.ok, timeout=120000
        ) as done:
            page.get_by_label("Voice audio file").set_input_files(
                {"name": "sample.wav", "mimeType": "audio/wav", "buffer": audio}
            )
        result = done.value.json()
        assert result["language"] == "auto" and "brown" in result["text"].lower()
        expect(message).to_have_value(result["text"])
        choice = page.get_by_role("button", name=re.compile("Use other transcript"))
        expect(choice).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        choice.press("Enter")
        expect(message).to_have_value(result["alternate"])
        choice.press("Enter")
        expect(message).to_have_value(result["text"])
        message.fill("Check a vegetarian brownie")
        expect(choice).to_have_count(0)
        page.reload()
        expect(message).to_have_value("")
        assert not writes
        print(
            "PASS bilingual file, English/Hindi drafts, keyboard swap, edit, 320px fit, no implicit submission, reload clears private draft"
        )
    finally:
        browser.close()
