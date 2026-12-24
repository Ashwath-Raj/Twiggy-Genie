"""Verify authored Bench capture, replay, and Twin evidence in a running application."""
import json
import os

from playwright.sync_api import expect, sync_playwright

base = os.environ["BASE_URL"]
assert base.startswith("http://127.0.0.1:")
token = os.environ["OPERATOR_TOKEN"]

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.add_init_script("sessionStorage.setItem('twiggy'," + json.dumps(token) + ")")
    page.goto(base)

    def lose_committed_response(route):
        if route.request.method != "POST":
            route.continue_()
            return
        upstream = route.fetch()
        assert upstream.ok and '"kind":"preview"' in upstream.text()
        route.abort()

    page.route("**/api/chat", lose_committed_response)
    page.get_by_role("textbox", name="Message Genie").fill("Order a dosa")
    page.get_by_role("button", name="Send to Genie").click()
    check = page.get_by_role("button", name="Check interrupted request")
    expect(check).to_be_visible(timeout=45000)
    page.unroute("**/api/chat", lose_committed_response)
    page.reload()
    check.click()
    expect(page.get_by_text("The request finished. Review the latest chat and cart.")).to_be_visible()
    headers = {"Authorization": "Bearer " + token}
    cart = page.request.get(base + "/api/cart", headers=headers).json()
    assert len(cart["items"]) == 1 and cart["items"][0]["quantity"] == 1
    assert page.request.get(base + "/api/orders", headers=headers).json() == []

    tools = page.get_by_role("button", name="Workspace tools")
    tools.click()
    page.get_by_role("button", name="Evaluation results").click()
    page.get_by_text("Configure evaluation suite", exact=True).click()
    page.get_by_label("Suite name").fill("Packaged synthetic consent suite")
    page.get_by_label("Dataset source").select_option("authored")
    with page.expect_response(lambda r: r.url.endswith("/bench/suites/run"), timeout=90000) as started:
        page.get_by_role("button", name="Run evaluation suite").click()
    assert started.value.status == 201
    original = started.value.json()
    assert original["context"]["passed"]
    expect(page.get_by_text("Packaged synthetic consent suite · Gate passed", exact=True)).to_be_visible()
    page.get_by_text("Packaged synthetic consent suite · Gate passed", exact=True).click()
    with page.expect_response(lambda r: r.url.endswith("/bench/replay"), timeout=90000) as replayed:
        page.get_by_role("button", name="Replay captured dataset").click()
    assert replayed.value.status == 200
    replay = replayed.value.json()
    assert replay["context"]["fixtures"] == original["context"]["fixtures"]
    assert replay["context"]["replayOf"] == original["id"]
    close = page.get_by_role("button", name="Close", exact=True)
    close.click()

    tools.click()
    page.get_by_role("button", name="Digital twin", exact=True).click()
    with page.expect_response(lambda r: r.url.endswith("/simulation/runs") and r.request.method == "POST", timeout=90000) as simulation:
        page.get_by_role("button", name="Run scenario", exact=True).click()
    assert simulation.value.status == 201
    result = simulation.value.json()["results"][0]
    assert result["passed"] and result["receipts"] == 1
    expect(page.get_by_text("Expected outcome · 1 receipt", exact=False)).to_be_visible()
    browser.close()

print("PASS interrupted chat recovery after reload, private authored Bench capture and replay, and a Digital Twin receipt")
