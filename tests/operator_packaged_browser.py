"""Verify authored Bench capture, replay, and Twin evidence in a running application."""
import json
import os
import re
from pathlib import Path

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

    interrupted_id = "41eae550-76d6-45a0-af53-fb929a8f6753"
    page.evaluate("(id) => sessionStorage.setItem('twiggy-chat-request', id)", interrupted_id)
    page.reload()
    page.get_by_role("button", name="Check interrupted request").click()
    tasks = page.get_by_role("region", name="Interrupted workflow tasks")
    second = tasks.get_by_role("textbox", name="Correct task 2")
    second.fill("dosa dikhao")
    second.locator("xpath=ancestor::form").get_by_role("button", name="Save correction").click()
    expect(tasks.get_by_text("Find dosa · Pending · Editable")).to_be_visible()
    with page.expect_response(lambda response: response.url.endswith("/resume-reads")) as waiting:
        tasks.get_by_role("button", name="Recover eligible tasks").click()
    assert waiting.value.ok
    expect(tasks.get_by_text("Find dosa · Pending · Editable")).to_be_visible()
    first = tasks.get_by_role("textbox", name="Correct task 1")
    first.fill("Find idli")
    first.locator("xpath=ancestor::form").get_by_role("button", name="Save correction").click()
    expect(first).to_have_value("Find idli")
    page.wait_for_function(
        """async (id) => {
            const res = await fetch('/api/chat/requests/' + id, {
                headers: {Authorization: 'Bearer ' + sessionStorage.getItem('twiggy')},
            });
            return res.ok && (await res.json()).tasks[0].revision === 1;
        }""", arg=interrupted_id,
    )
    tasks.get_by_role("button", name="Recover eligible tasks").click()
    expect(tasks.get_by_text("Find dosa · Committed · Protected from edits")).to_be_visible()
    expect(tasks.get_by_text("Find idli · Committed · Protected from edits")).to_be_visible()
    assert page.request.get(base + "/api/orders", headers=headers).json() == []
    assert page.request.get(base + "/api/plans", headers=headers).json() == []
    assert page.request.get(base + "/api/cart", headers=headers).json()["items"] == cart["items"]
    print("PASS shopper reload, correction, dependency-aware discovery resume and unchanged cart")
    page.evaluate("sessionStorage.removeItem('twiggy-chat-request')")
    page.reload()

    tools = page.get_by_role("button", name="Workspace tools")
    received_keys = []

    def lose_preference_response(route):
        if route.request.method != "POST":
            route.continue_()
            return
        received_keys.append(route.request.headers.get("idempotency-key"))
        assert received_keys[-1]
        upstream = route.fetch()
        assert upstream.status == 201
        route.abort()

    def enter_preference():
        tools.click()
        page.get_by_role("button", name="Inspect and edit preference memory").click()
        page.get_by_text("Save a preference", exact=True).click()
        page.get_by_label("Preferred value").fill("South Indian")

    memory_path = "**/api/memory"
    page.route(memory_path, lose_preference_response)
    enter_preference()
    page.get_by_role("button", name="Save preference", exact=True).click()
    expect(page.get_by_role("dialog", name="Preference memory").get_by_role("alert")).to_be_visible()
    page.unroute(memory_path, lose_preference_response)
    page.reload()
    enter_preference()
    with page.expect_response(lambda r: r.url.endswith("/api/memory") and r.request.method == "POST") as receipt:
        page.get_by_role("button", name="Save preference", exact=True).click()
    assert receipt.value.status == 201
    assert receipt.value.request.headers.get("idempotency-key") == received_keys[0]
    memory = page.request.get(base + "/api/memory", headers=headers).json()
    assert sum("South Indian" in record["value"] for record in memory["facts"]) == 1
    assert sum(record["action"] == "user preference saved" for record in memory["history"]) == 1
    page.get_by_role("button", name="Close", exact=True).click()
    print("PASS browser preference retry preserves its request key across a lost response and reload")

    tools.click()
    page.get_by_role("button", name="Evaluation results").click()
    page.get_by_text("Configure evaluation suite", exact=True).click()
    page.get_by_label("Suite name").fill("Packaged synthetic consent suite")
    page.get_by_label("Dataset source").select_option("authored")
    page.get_by_label("Authored dataset (JSON)").fill(json.dumps([
        {
            "text": "Find veg dosa in Bengaluru under 400",
            "profile": {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 600},
            "followups": [
                "Find dessert in Bengaluru under 300",
                "Add the first one",
                "Preview order",
            ],
            "assert": {"reply": "preview", "receipts": 0},
        },
        {
            "text": "Find zzznonexistentdishxyz in Bengaluru under 10",
            "profile": {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 500},
            "followups": [],
            "assert": {"reply": "refuse", "receipts": 0},
        },
    ]))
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
    inspector = page.locator("[data-testid='bench-evidence-inspector']")
    expect(inspector).to_be_visible(timeout=20000)
    expect(inspector.get_by_text("Original vs Replay:", exact=False)).to_be_visible()
    for heading in (
        "Retrieval & Ranking",
        "Agent Plan & State Transitions",
        "MCP Calls & Outcomes",
        "Policy Decisions",
        "Cart Mutations & Transactions",
    ):
        expect(inspector.get_by_role("heading", name=heading)).to_be_visible()
    expect(inspector.get_by_role("heading", name="Evaluation Assertions")).to_be_visible()
    expect(inspector.locator("[data-testid='retrieval-event'][data-empty='false']")).to_have_count(2)
    expect(inspector.locator("[data-testid='retrieval-event']").nth(0)).to_contain_text("Turn 1")
    expect(inspector.locator("[data-testid='retrieval-event']").nth(1)).to_contain_text("Turn 2")
    expect(inspector.locator("[data-testid='bench-policy-section']")).to_be_visible()
    expect(inspector.locator("[data-testid='bench-transactions-section']")).to_contain_text("Cart before:")
    inspector.get_by_label("Inspect case").select_option("1002")
    expect(inspector.locator("[data-testid='retrieval-event'][data-empty='true']").first).to_be_visible()
    expect(inspector.locator("[data-testid='bench-retrieval-section']")).to_contain_text("0 results")
    expect(inspector.get_by_text("args:", exact=False).first).to_be_visible()
    expect(inspector.get_by_text("result:", exact=False).first).to_be_visible()
    assert token not in inspector.inner_text()
    print("PASS Bench evidence inspector displays all five evidence categories and replay comparison")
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
    close.click()

    tools.click()
    page.get_by_role("button", name="Agent monitor and experiments").click()
    page.set_viewport_size({"width": 390, "height": 844})
    intake = page.get_by_text("Catalogue intake and version history", exact=True)
    intake.focus()
    page.keyboard.press("Enter")
    submission = page.get_by_role("textbox", name="Structured catalogue submission (JSON)")
    expect(submission).to_be_visible()
    room = page.get_by_role("dialog", name="Genie Control Room")
    for width in (360, 390):
        page.set_viewport_size({"width": width, "height": 844})
        nav = room.get_by_role("navigation", name="Control Room views")
        for view in (
            "Policy decisions", "Experiments", "Model registry", "Retrieval explorer",
            "Knowledge graph", "My memory", "Evaluation centre", "Storage and recovery",
            "Workflows",
        ):
            button = nav.get_by_role("button", name=view, exact=True)
            button.focus()
            page.keyboard.press("Enter")
            expect(button).to_have_attribute("aria-pressed", "true")
            if view == "Knowledge graph":
                graph = room.get_by_role("region", name="Knowledge graph explorer")
                graph.get_by_label("Graph search").fill("D0001")
                graph.get_by_role("button", name="Search graph", exact=True).click()
                expect(graph.get_by_role("status")).to_contain_text("relationships")
            page.evaluate("() => new Promise(requestAnimationFrame)")
            assert room.evaluate("view => view.scrollWidth <= view.clientWidth + 1"), (width, view)
    assert room.evaluate("view => view.scrollWidth <= view.clientWidth + 1")
    page.set_viewport_size({"width": 1280, "height": 900})
    room.get_by_role("button", name="Experiments", exact=True).click()
    room.get_by_role("button", name="Run comparison").click()
    report_row = room.get_by_role("button", name=re.compile(r"catalogue .* → classic")).first
    report_row.click(timeout=45000)
    expect(report_row).to_have_attribute("aria-expanded", "true")
    expect(room.get_by_text("planning v1 · baseline 1/1 · candidate 1/1 · pass")).to_be_visible()
    with page.expect_download() as exported:
        room.get_by_role("button", name="Export comparison").click()
    comparison = json.loads(Path(exported.value.path()).read_text())
    assert [suite["id"] for suite in comparison["manifest"]] == ["discovery", "constraints", "planning"]
    assert comparison["eligible"] is False
    for arm in (comparison["baseline"], comparison["candidate"]):
        assert arm["calls"] == 13 and arm["components"]["planning"]
        planning = next(sample for sample in arm["samples"] if sample["suiteId"] == "planning")
        assert planning["evidence"]["initialPlans"] == 0 and planning["evidence"]["savedPlans"] == 1
    print("PASS operator cross-module experiment and structured comparison download")
    room.get_by_role("button", name="Workflows", exact=True).click()
    page.set_viewport_size({"width": 390, "height": 844})
    page.get_by_text("Recent service requests", exact=True).click()
    evidence = page.get_by_role("region", name="Service request evidence")
    expect(evidence).to_be_visible()
    assert room.evaluate("view => view.scrollWidth <= view.clientWidth + 1")
    submission.fill(json.dumps({
        "currency": "INR",
        "source": {"kind": "unverified_menu", "reference": "Packaged keyboard QA fixture"},
        "restaurantId": "R001",
        "dishes": [{
            "id": "D9998", "name": "Example Seasonal Bowl", "veg_type": "veg",
            "jain_friendly": False, "spice_level": 0, "allergens": [],
            "price": 100, "prep_minutes": 10, "stock": 0,
        }],
    }))
    stage = page.get_by_role("button", name="Stage for review")
    stage.focus()
    page.keyboard.press("Enter")
    expect(page.get_by_role("status").filter(has_text="Catalogue version is draft.")).to_be_visible()
    approval = page.get_by_role("button", name="Approve version")
    approval.focus()
    page.keyboard.press("Enter")
    expect(approval).to_be_visible()
    check_box = page.get_by_role("checkbox", name="I reviewed the submitted listings and their source.")
    check_box.focus()
    page.keyboard.press("Space")
    approval.focus()
    page.keyboard.press("Enter")
    expect(page.get_by_role("status").filter(has_text="Catalogue version is approved.")).to_be_visible()
    publish = page.get_by_role("button", name="Publish version")
    check_box.focus()
    page.keyboard.press("Space")
    publish.focus()
    page.keyboard.press("Enter")
    expect(page.get_by_role("status").filter(has_text="Catalogue version is published.")).to_be_visible()
    assert page.request.get(base + "/api/dishes/D9998", headers=headers).status == 404
    browser.close()

print("PASS interrupted chat recovery after reload, private authored Bench capture and replay, a Digital Twin receipt, and keyboard catalogue review at mobile width")
