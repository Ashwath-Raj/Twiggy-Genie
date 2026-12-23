"""Verify keyboard checkout and local audio upload on a selected browser engine."""
import os
from pathlib import Path
import re
import json
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
ENGINE = os.environ.get("TWIGGY_BROWSER", "chromium")
AXE = os.environ.get("AXE")
expect.set_options(timeout=20000)


def post(path, body, token=""):
    request = Request(BASE + "/api/" + path, data=json.dumps(body).encode(),
                      headers={"Content-Type": "application/json", "Authorization": "Bearer " + token})
    with urlopen(request, timeout=25) as response:
        return response.read()


def audit(page, view):
    if not AXE:
        return
    page.evaluate(Path(AXE).read_text())
    findings = page.evaluate("""async()=> (await axe.run(document,{
        runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})
      ).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)}))""")
    print(f"AXE {ENGINE} {view}: {json.dumps(findings)}", flush=True)
    assert not findings, (ENGINE, view, findings)


def button(root, title):
    return root.get_by_role("button", name=title, exact=True)


def keyboard(page):
    page.goto(BASE, wait_until="domcontentloaded")
    expect(page.locator(".dish").first).to_be_visible()
    audit(page, "storefront")
    skip = page.get_by_role("link", name="Skip to content")
    skip.focus()
    page.keyboard.press("Enter")
    expect(page.get_by_role("main")).to_be_focused()
    tools = button(page, "Workspace tools")
    tools.focus()
    page.keyboard.press("Enter")
    dialog = page.get_by_role("dialog", name="Workspace tools")
    expect(dialog).to_be_visible()
    assert page.evaluate("document.activeElement.closest('dialog') !== null")
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(tools).to_be_focused()
    page.locator(".dish .add").first.focus()
    page.keyboard.press("Enter")
    cart = button(page, "Cart, 1 items")
    expect(cart).to_be_visible()
    cart.focus()
    page.keyboard.press("Enter")
    review = page.get_by_role("dialog").get_by_role("button", name=re.compile("Review order"))
    review.focus()
    page.keyboard.press("Enter")
    approve = page.get_by_role("button", name=re.compile("Confirm order"))
    expect(approve).to_be_visible()
    audit(page, "checkout preview")
    approve.focus()
    page.keyboard.press("Enter")
    expect(page.locator(".tracker").last).to_contain_text("placed")
    print(f"PASS {ENGINE} keyboard-only navigation, Escape/focus return and checkout", flush=True)


def voice_upload(page):
    token = json.loads(post("eval/token", {"city": "Bengaluru", "diet": "nonveg", "budget": 1200, "allergens": []}))["token"]
    clip = post("voice/speak", {"text": "Please show me a chocolate brownie.", "lang": "en-IN"}, token)
    page.goto(BASE, wait_until="domcontentloaded")
    expect(page.locator(".dish").first).to_be_visible()
    button(page, "Chat").click()
    with page.expect_file_chooser() as upload:
        button(page, "Upload audio clip").click()
    upload.value.set_files({"name": "sample.wav", "mimeType": "audio/wav", "buffer": clip})
    text = page.get_by_role("textbox", name="Message Genie")
    expect(text).to_have_value(re.compile("brown", re.I), timeout=60000)
    assert page.locator(".bubble").count() == 0
    text.fill("Find chocolate brownie")
    text.press("Enter")
    expect(page.locator(".answer .dish").first).to_be_visible()
    print(f"PASS {ENGINE} file chooser → local speech → editable draft → explicit send", flush=True)


with sync_playwright() as pw:
    browser = getattr(pw, ENGINE).launch()
    try:
        with browser.new_context(viewport={"width": 1360, "height": 900}) as context:
            keyboard(context.new_page())
        with browser.new_context(viewport={"width": 1360, "height": 900}) as context:
            voice_upload(context.new_page())
    finally:
        browser.close()
