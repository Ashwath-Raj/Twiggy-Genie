"""Check actual read, retry and authorization states on a disposable loopback build.
The injected 503s are transport faults only. All successful reads, 403s and writes use the service.
"""

import json
import os
import re
import uuid
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = os.environ["BASE_URL"].rstrip("/")
assert re.fullmatch(r"http://127\.0\.0\.1:\d+", base)
operator = os.environ["OPERATOR_TOKEN"]
axe = Path(os.environ["AXE"]).read_text()
problems = []
expect.set_options(timeout=16000)
widths = [320, 390, 1280]
states = []


def record(screen, *checks, **proof):
    event = dict(screen=screen, assertions=checks, **proof)
    print(json.dumps(event, ensure_ascii=False), flush=True)
    states.append(event)


def button(scope, label):
    return scope.get_by_role("button", name=label, exact=True)


def press(locator):
    locator.focus()
    expect(locator).to_be_focused()
    locator.press("Enter")


def dialog(page):
    return page.get_by_role("dialog")


def close(page):
    page.keyboard.press("Escape")
    expect(dialog(page)).to_have_count(0)


def open_tool(page, label):
    press(button(page, "Workspace tools"))
    press(button(dialog(page), label))


def new_page(browser, token=""):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.set_default_timeout(16000)
    page.on("pageerror", lambda e: problems.append(str(e)[:100]))
    if token:
        page.add_init_script("sessionStorage.setItem('twiggy'," + json.dumps(token) + ")")
    return page


def visit(page):
    page.goto(base)
    expect(page.locator(".dish").first).to_be_visible(timeout=35000)


def check(page, screen, *cases):
    # Keyboard focus has to stay inside each open modal at narrow and wide sizes.
    region = dialog(page) if dialog(page).count() else page.locator("body")
    expect(region).to_be_visible()
    for width in widths:
        page.set_viewport_size({"width": width, "height": 700 if width < 600 else 900})
        page.evaluate("() => new Promise(r=> requestAnimationFrame(()=>requestAnimationFrame(r)))")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), (
            screen,
            width,
            "page",
        )
        assert region.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (screen, width, "region")
        if dialog(page).count():
            page.keyboard.press("Tab")
            assert page.evaluate("document.activeElement.closest('dialog')!==null"), (
                screen,
                width,
                "focus",
            )
    assert operator not in region.inner_text()
    page.evaluate(axe)
    findings = page.evaluate(
        """async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>[v.id,v.nodes.slice(0,3).map(n=>n.target)])"""
    )
    if findings:
        problems.append([screen, findings])
        print("AXE", screen, findings, flush=True)
    record(
        screen,
        *cases,
        widths=widths,
        keyboard="Tab" if dialog(page).count() else "page",
        axeWidth=1280,
        axeViolations=len(findings),
    )


def fault(page, path, label, enter, visible, *, denied="", empty=None):
    intercepted = []
    message = "Interrupted read for " + label

    def intercept(route):
        intercepted.append(1)
        expect(page.get_by_text("Loading " + label + "…", exact=True)).to_be_visible()
        if empty:
            expect(page.get_by_text(empty, exact=False)).to_have_count(0)
        if denied:
            headers = {**route.request.headers, "authorization": "Bearer " + denied}
            response = route.fetch(headers=headers)
            assert response.status == 403
            route.fulfill(response=response)
        else:
            route.fulfill(status=503, json={"error": {"message": message}})

    page.route("**/api/" + path, intercept, times=1)
    enter()
    retry = button(page, "Retry " + label)
    expect(retry).to_be_visible()
    assert intercepted == [1]
    expect(retry.locator('xpath=ancestor::*[@role="alert"]')).to_be_visible()
    if not denied:
        expect(page.get_by_text(message, exact=True)).to_be_visible()
    if empty:
        expect(page.get_by_text(empty, exact=False)).to_have_count(0)
    with page.expect_response(
        lambda r: r.url.startswith(base + "/api/" + path.split("?")[0]) and r.status == 200
    ) as result:
        press(retry)
    assert result.value.ok
    expect(retry).to_have_count(0)
    expect(visible).to_be_visible()
    record(
        label,
        "loading",
        "actual 403" if denied else "503",
        "alert",
        "keyboard retry",
        "HTTP 200",
        "success",
        suppressedFalseEmpty=bool(empty),
    )


def failed_action(page, path, submit, busy, success):
    label = submit

    def block(route):
        expect(button(page, busy)).to_be_disabled()
        route.fulfill(status=503, json={"error": {"message": "Action service unavailable"}})

    page.route("**/api/" + path, block, times=1)
    press(button(page, submit))
    expect(page.get_by_text("Action service unavailable", exact=True)).to_be_visible()
    expect(button(page, submit)).to_be_enabled()
    with page.expect_response(
        lambda r: r.url == base + "/api/" + path and r.request.method != "GET" and r.ok, timeout=60000
    ) as response:
        press(button(page, submit))
    assert response.value.ok
    if path != "profile":
        expect(button(page, submit)).to_be_enabled(timeout=60000)
    expect(success).to_be_visible(timeout=60000)
    expect(page.get_by_text("Action service unavailable", exact=True)).to_have_count(0)
    record(label, "pending disabled", "503", "error", "manual resubmit", "success")


def validate(field, bad, good):
    field.fill(bad)
    assert not field.evaluate("e=>e.checkValidity()")
    field.fill(good)
    assert field.evaluate("e=>e.checkValidity()")


def shopper(browser):
    p = new_page(browser)
    d = dialog(p)
    fault(p, "access", "your account", lambda: p.goto(base), p.locator(".dish").first)
    fault(
        p,
        "restaurants/search",
        "restaurants and dishes",
        lambda: press(button(p, "Veg only")),
        p.locator(".dish").first,
    )
    composer = p.get_by_role("textbox", name="Message Genie")
    expect(composer).to_be_enabled()
    composer.focus()
    expect(button(p, "Send to Genie")).to_be_disabled()
    check(p, "Storefront", "menu success", "empty message disabled")
    press(button(p, "Workspace tools"))
    for restricted in ["Agent monitor and experiments", "Digital twin", "Manage restaurant operations"]:
        expect(button(d, restricted)).to_have_count(0)
    check(p, "Shopper tools", "operator actions hidden")
    close(p)
    expect(button(p, "Workspace tools")).to_be_focused()
    press(button(p, "Sign in"))
    press(button(p, "Create an account"))
    validate(d.get_by_label("Email"), "not-an-email", "check-" + uuid.uuid4().hex + "@example.test")
    check(p, "Account registration", "invalid email", "corrected email")
    close(p)
    press(button(p, "Cart 0"))
    expect(d.get_by_text("Your cart is empty")).to_be_visible()
    check(p, "Cart", "empty")
    close(p)
    press(button(p, "Saved dishes").first)
    expect(d).to_contain_text("Tap the heart")
    check(p, "Saved dishes", "empty")
    close(p)
    fault(
        p,
        "orders",
        "order history",
        lambda: press(button(p, "Orders")),
        d.get_by_text("No orders yet.", exact=False),
        empty="No orders yet.",
    )
    check(p, "Order history", "empty")
    close(p)
    press(button(p, "Filters"))
    validate(d.get_by_label("Max price"), "-1", "1")
    check(p, "Filters", "price validation")
    press(button(d, "Show results"))
    expect(p.get_by_text("No dishes match those filters.", exact=False)).to_be_visible()
    press(button(p, "See all dishes"))
    expect(d).to_contain_text("No dishes match")
    check(p, "Explore dishes", "empty after filtering")
    close(p)
    press(button(p, "Reset"))
    expect(p.locator(".dish").first).to_be_visible()
    press(button(p, "View all"))
    expect(d.locator("button").nth(1)).to_be_visible()
    check(p, "Restaurants", "available restaurants")
    close(p)
    press(p.locator(".dish .photoBtn").first)
    check(p, "Dish details", "catalogue selection")
    fault(
        p,
        "menu",
        "restaurant menu",
        lambda: press(d.get_by_text("View menu", exact=False)),
        d.get_by_text("City-level coverage", exact=False),
    )
    check(p, "Restaurant menu", "success")
    close(p)
    fault(
        p,
        "memory",
        "recent preferences",
        lambda: press(p.locator(".city")),
        button(d, "Save preferences"),
    )
    validate(d.get_by_label("Order limit"), "-1", "725")
    check(p, "Preferences", "validation", "profile loaded")
    failed_action(
        p,
        "profile",
        "Save preferences",
        "Saving preferences…",
        p.get_by_text("Preferences saved", exact=True),
    )
    visit(p)
    press(p.locator(".city"))
    expect(d.get_by_label("Order limit")).to_have_value("725")
    record("Preferences", "persisted after reload")
    close(p)
    fault(
        p,
        "memory",
        "preference memory",
        lambda: open_tool(p, "Inspect and edit preference memory"),
        d.get_by_text("No stored preferences."),
        empty="No stored preferences.",
    )
    check(p, "Preference memory", "empty")
    close(p)
    open_tool(p, "Find food by text, photo or menu")
    validate(d.get_by_label("Describe your dish"), "", "dosa")
    failed_action(
        p,
        "discovery/search",
        "Find dishes",
        "Searching…",
        d.get_by_text("matching dish families", exact=False),
    )
    check(p, "Food discovery", "validated search", "matches")
    close(p)
    fault(
        p,
        "recommendations/groups",
        "recommendation groups",
        lambda: open_tool(p, "Meal recommendations"),
        button(d, "Find recommendations"),
    )
    failed_action(
        p,
        "recommendations",
        "Find recommendations",
        "Checking menus…",
        d.get_by_text("recommendations ·", exact=False),
    )
    check(p, "Meal recommendations", "success")
    close(p)
    fault(
        p,
        "plans",
        "meal plans",
        lambda: open_tool(p, "Meal plans, schedules, shared carts and spending"),
        d.get_by_text("Your saved plans will appear here."),
        empty="Your saved plans will appear here.",
    )
    validate(d.get_by_label("Total plan budget"), "-1", "800")
    check(p, "Meal plans", "empty", "budget validation")
    fault(
        p,
        "reminders",
        "scheduled drafts",
        lambda: press(button(d, "Scheduled drafts")),
        d.get_by_text("Choose Schedule draft", exact=False),
    )
    check(p, "Scheduled drafts", "empty")
    fault(
        p,
        "shared-groups",
        "shared groups",
        lambda: press(button(d, "Shared groups")),
        d.get_by_text("No shared groups yet.", exact=False),
        empty="No shared groups yet.",
    )
    validate(d.get_by_label("Your contribution limit"), "-2", "500")
    check(p, "Shared groups", "empty", "contribution validation")
    fault(
        p,
        "spending?**",
        "spending",
        lambda: press(button(d, "Spending")),
        d.get_by_label("Additional spending scenario"),
    )
    d.get_by_label("Date in period").fill("")
    expect(d.get_by_role("alert")).to_contain_text("Select a date")
    check(p, "Spending", "date validation")
    close(p)
    fault(
        p,
        "runs",
        "evaluation runs",
        lambda: open_tool(p, "Evaluation results"),
        d.get_by_role("combobox", name="Evaluation run", exact=True),
        empty="No recorded runs.",
    )
    d.get_by_label("Search traces").fill("no_such_case_123")
    expect(d.get_by_text("No cases match the selected filters.")).to_be_visible()
    check(p, "Genie Bench", "empty filtered cases", "shopper read access")
    close(p)
    return p


def receipt_and_retry(browser):
    p = new_page(browser)
    visit(p)
    d = dialog(p)
    token = p.evaluate("sessionStorage.getItem('twiggy')")

    def get(path):
        response = p.request.get(base + "/api/" + path, headers={"Authorization": "Bearer " + token})
        assert response.ok
        return response.json()

    def planning():
        open_tool(p, "Meal plans, schedules, shared carts and spending")
        d.get_by_label("Plan name").fill("Response recovery")
        d.get_by_label("Total plan budget").fill("1600")

    committed = []

    def drop(route):
        if route.request.method != "POST":
            route.continue_()
            return
        received = route.fetch()
        assert received.ok
        committed.append((route.request.headers["idempotency-key"], received.json()["id"]))
        route.abort()

    planning()
    p.route("**/api/plans", drop)
    press(button(d, "Generate meal plan"))
    expect(d.get_by_role("alert")).to_be_visible()
    assert len(committed) == 1
    assert [row["id"] for row in get("plans")] == [committed[0][1]]
    p.unroute("**/api/plans", drop)
    visit(p)
    planning()
    expect(d.get_by_role("heading", name="Response recovery")).to_be_visible()
    with p.expect_response(
        lambda r: r.url.endswith("/api/plans") and r.request.method == "POST"
    ) as receipt:
        press(button(d, "Generate meal plan"))
    assert receipt.value.ok
    assert (receipt.value.request.headers["idempotency-key"], receipt.value.json()["id"]) == committed[
        0
    ]
    assert [row["id"] for row in get("plans")] == [committed[0][1]]
    expect(d.get_by_role("heading", name="Response recovery")).to_be_visible()
    check(
        p,
        "Saved meal plan",
        "committed response dropped",
        "reloaded",
        "identical retry key",
        "one plan",
    )
    close(p)
    press(p.locator(".dish .heart").first)
    visit(p)
    press(button(p, "Saved dishes").first)
    expect(d.locator(".dish")).to_have_count(1)
    check(p, "Saved dish after reload", "one selection persists")
    close(p)
    press(p.locator(".dish .add").first)
    press(button(p, "Cart 1"))
    press(button(d, "Start group order"))
    invitation = d.locator("input[readonly]").input_value()
    guest = new_page(browser)
    fault(
        guest,
        "group",
        "group invitation",
        lambda: guest.goto(invitation),
        button(guest, "Suggest").first,
    )
    check(guest, "Group invitation", "host review required", "guest menu loaded")
    press(button(guest, "Suggest").first)
    expect(guest.get_by_text("Sent to host", exact=True)).to_be_visible()
    expect(button(d, "Decline")).to_be_visible()
    press(button(d, "Decline"))
    expect(button(d, "Decline")).to_have_count(0)
    guest.close()
    check(p, "Cart and proposals", "one retained item", "invitation", "host declined")
    press(d.get_by_role("button", name="Review order"))
    approve = p.get_by_role("button", name="Confirm order")
    expect(approve).to_be_visible()
    assert get("orders") == []
    check(p, "Chat and checkout", "preview", "zero purchases before consent")
    press(approve)
    expect(p.locator(".tracker").last).to_be_visible()
    assert len(get("orders")) == 1
    press(button(p, "Cancel order"))
    press(button(p, "Confirm cancellation"))
    expect(p.locator(".tracker").last).to_contain_text("cancelled")
    visit(p)
    press(button(p, "Orders"))
    expect(d).to_contain_text("cancelled")
    (order,) = get("orders")
    assert order["status"] == "CANCELLED"
    fault(
        p,
        "orders/" + order["order_id"] + "/events",
        "order timeline",
        lambda: press(button(d, "View order timeline")),
        d.get_by_text("cancelled ·", exact=False).last,
    )
    timeline = d.locator('[aria-label="Order timeline"]')
    expect(timeline).to_contain_text("placed")
    expect(timeline).to_contain_text("cancelled")
    check(p, "Receipt and order timeline", "approved", "cancelled", "receipt persisted after reload")
    close(p)
    p.close()


def ops(browser, user):
    p = new_page(browser, operator)
    visit(p)
    d = dialog(p)
    other = user.evaluate("sessionStorage.getItem('twiggy')")
    headers = {"Authorization": "Bearer " + operator}

    def read(path):
        r = p.request.get(base + "/api/" + path, headers=headers)
        assert r.ok
        return r.json()

    # The fixture seeds pending tasks only. The actual corrections, reads and only
    # approved write below are performed through the released browser UI.
    request = "1ba1d1e4-5416-4093-93fc-d545ab14c6c6"
    p.evaluate("(id)=>sessionStorage.setItem('twiggy-chat-request',id)", request)
    task_url = "chat/requests/" + request
    tasks = p.get_by_role("region", name="Interrupted workflow tasks")

    def pending():
        p.reload()
        press(button(p, "Check interrupted request"))
        expect(tasks).to_be_visible()

    pending()
    for index, text in [(1, "मुझे R001 का मेनू दिखाओ"), (2, "दूसरा वाला ऐड करो")]:
        field = tasks.get_by_label("Correct task " + str(index))
        field.fill(text)
        with p.expect_response(lambda response: response.url.endswith("/tasks/" + str(index))) as saved:
            press(button(field.locator("xpath=ancestor::form"), "Save correction"))
        assert saved.value.status == 200
    pending()
    assert [t["revision"] for t in read(task_url)["tasks"]] == [1, 1]
    press(button(tasks, "Recover eligible tasks"))
    add = tasks.get_by_role("button", name=re.compile("^Add 1 × .* to cart$"))
    expect(add).to_be_visible()
    selected = read(task_url)["tasks"][1]["selected"]
    assert read("cart")["items"] == [] and read("orders") == []
    pending()
    expect(add).to_contain_text(selected["name"])
    check(
        p,
        "Interrupted selection",
        "mixed script",
        "dependent tasks",
        "reloaded review",
        "no implicit write",
    )
    with p.expect_response(lambda response: response.url.endswith("/tasks/2")) as consent:
        press(add)
    assert consent.value.ok, consent.value.json().get("error", {}).get("code")
    expect(add).to_have_count(0)
    pending()
    expect(add).to_have_count(0)
    assert read("orders") == []
    items = read("cart")["items"]
    assert [(item["id"], item["quantity"]) for item in items] == [(selected["id"], 1)]
    record(
        "Interrupted selection", "explicit cart consent", "persisted once after reload", "zero orders"
    )
    p.evaluate("sessionStorage.removeItem('twiggy-chat-request')")
    visit(p)

    def chat(token):
        request_id = str(uuid.uuid4())
        response = p.request.post(
            base + "/api/chat",
            headers={"Authorization": "Bearer " + token},
            data={"request_id": request_id, "text": "Find dosa"},
            timeout=45000,
        )
        assert response.ok
        flow = re.search(r'"flow_id"\s*:\s*"([0-9a-f-]+)"', response.text())
        assert flow
        return flow.group(1), request_id

    foreign, private = chat(other)
    own, identity = chat(operator)
    picker = d.get_by_label("Inspect workflow")
    fault(
        p,
        "control",
        "operator records",
        lambda: open_tool(p, "Agent monitor and experiments"),
        picker,
        denied=other,
    )
    room = d.locator(".control-room")
    room.get_by_label("Search workflows").fill("missing-workflow")
    expect(room.get_by_text("No workflows match the current filters.")).to_be_visible()
    room.get_by_label("Search workflows").fill("")
    picker.select_option(foreign)
    expect(room.get_by_text("Private results are only available", exact=False)).to_be_visible()
    expect(room.get_by_text("Investigate this session")).to_have_count(0)
    assert private not in d.inner_text()
    assert (
        p.request.get(
            base + "/api/control/workflows/" + foreign + "/investigation", headers=headers
        ).status
        == 404
    )
    fault(
        p,
        "control/workflows/" + own + "/investigation",
        "session investigation",
        lambda: picker.select_option(own),
        room.get_by_text("Investigate this session", exact=True),
    )
    press(room.get_by_text("Investigate this session", exact=True))
    expect(room).to_contain_text("Chat request " + identity)
    expect(room).to_contain_text("/api/chat")
    expect(room).to_contain_text("/mcp")
    assert private not in d.inner_text()
    check(
        p,
        "Workflows",
        "empty filter",
        "actual foreign investigation 404",
        "identity hidden",
        "owner request joined",
    )
    nav = room.get_by_role("navigation", name="Control Room views")

    def tab(title):
        press(button(nav, title))
        expect(button(nav, title)).to_have_attribute("aria-pressed", "true")

    tab("Policy decisions")
    expect(room.get_by_text("Recent policy decisions")).to_be_visible()
    check(p, "Policy decisions", "successful navigation")
    tab("Experiments")
    row = room.get_by_role("button", name=re.compile(r"catalogue .* → classic")).first
    failed_action(p, "control/experiments", "Run comparison", "Running…", row)
    press(row)
    expect(button(room, "Export comparison")).to_be_visible()
    check(p, "Experiments", "paired comparison", "report expanded")
    tab("Model registry")
    expect(room.get_by_text("Deployment history")).to_be_visible()
    check(p, "Model registry", "active configuration")
    tab("Retrieval explorer")
    validate(room.get_by_label("Query", exact=True), "", "dosa")
    failed_action(
        p,
        "discovery/explore",
        "Inspect candidates",
        "Retrieving…",
        room.get_by_text(re.compile(r"Dataset .* candidates ·")),
    )
    check(p, "Retrieval explorer", "validation", "ranked candidates")
    tab("Knowledge graph")
    validate(room.get_by_label("Graph search"), "", "D0001")
    failed_action(
        p,
        "discovery/graph",
        "Search graph",
        "Search graph",
        room.get_by_role("status").filter(has_text="relationships"),
    )
    check(p, "Knowledge graph", "validation", "relationships")
    tab("My memory")
    expect(room.get_by_text("No stored preferences.")).to_be_visible()
    check(p, "Operator memory", "empty")
    tab("Evaluation centre")
    expect(room.get_by_role("combobox", name="Evaluation run", exact=True)).to_be_visible()
    press(room.get_by_text("Configure evaluation suite", exact=True))
    expect(button(room, "Run evaluation suite")).to_be_disabled()
    check(p, "Operator Bench", "empty suite selection disabled")
    tab("Storage and recovery")
    expect(room.get_by_text("Catalogue index", exact=True)).to_be_visible()
    check(p, "Storage and recovery", "index status")
    close(p)
    visit(p)
    open_tool(p, "Agent monitor and experiments")
    tab("Experiments")
    expect(row).to_be_visible()
    record("Experiments", "persisted after reload")
    close(p)
    fault(
        p,
        "operations/R001",
        "restaurant operations",
        lambda: open_tool(p, "Manage restaurant operations"),
        d.get_by_text("Menu & inventory", exact=True),
        denied=other,
    )
    validate(d.get_by_label("Price", exact=False).first, "-1", "120")
    check(p, "Restaurant operations", "validation", "authorized menu")
    close(p)
    fault(
        p,
        "simulation/runs",
        "scenario reports",
        lambda: open_tool(p, "Digital twin"),
        button(d, "Run scenario"),
        denied=other,
    )
    validate(d.get_by_label("Fixture seed"), "-1", "112")
    check(p, "Digital twin", "validation", "role restored")
    close(p)
    p.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    try:
        receipt_and_retry(browser)
        user = shopper(browser)
        ops(browser, user)
        assert not problems, problems
        print(
            json.dumps(
                {
                    "status": "PASS",
                    "events": len(states),
                    "screens": len({s["screen"] for s in states if "widths" in s}),
                    "axeViolations": 0,
                    "pageErrors": 0,
                }
            )
        )
    finally:
        browser.close()
