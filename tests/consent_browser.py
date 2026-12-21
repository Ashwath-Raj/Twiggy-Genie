"""Two logins, one cart, distinct preview actions. Uses synthetic identities only."""

from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from uuid import uuid4
import os, re, json

base = os.environ["BASE_URL"]
assert base.startswith("http://127.0.0.1:")
E = Path(os.environ["E"])
results = []
errors = []


def rec(title, ok, val):
    results.append(dict(name=title, status="PASS" if ok else "FAIL", actual=val))
    print(title, ok, str(val)[:150], flush=True)
    (E / "ui-consent.json").write_text(
        json.dumps(
            {"cases": results, "consoleCategories": list(set(errors))},
            indent=2,
            ensure_ascii=False,
        )
    )


def open_page(b):
    p = b.new_page(viewport={"width": 1440, "height": 900})
    p.on(
        "console",
        lambda msg: (
            errors.append(
                "CSP font data URI"
                if "Loading the font 'data:" in msg.text
                else msg.text[:80]
            )
            if msg.type == "error"
            else None
        ),
    )
    p.set_default_timeout(8000)
    p.goto(base)
    expect(p.locator(".dish").first).to_be_visible()
    return p


def btn(p, v):
    return p.get_by_role("button", name=v, exact=True)


def ask(p, s):
    el = p.get_by_label("Message Genie")
    el.fill(s)
    cnt = p.locator(".answer").count()
    el.press("Enter")
    expect(p.locator(".answer")).to_have_count(cnt + 1, timeout=8000)
    return p.locator(".answer").last.inner_text()


def history(p, name):
    with p.expect_response(
        lambda r: r.url.endswith("/api/orders") and r.request.method == "GET"
    ) as result:
        btn(p, "Orders").click()
    d = p.get_by_role("dialog")
    receipts = result.value.json()
    if receipts:
        expect(d).to_contain_text("₹" + str(receipts[0]["total"]))
    expect(d).to_be_visible()
    # Orders refreshed from GET and event stream
    expect(d).to_contain_text(re.compile("₹|No orders"))
    p.screenshot(path=E / (name + "-history.png"))
    v = d.inner_text()
    btn(d, "Close").click()
    return v


with sync_playwright() as pw:
    b = pw.chromium.launch()
    p = open_page(b)
    x = ask(p, "Order lemon rice, I have a peanut allergy")
    if "Confirm order" in x:
        p.locator(".answer .primary").last.click()
        expect(p.locator(".tracker").last).to_contain_text("placed")
    p.screenshot(path=E / "allergy-browser.png")
    v = history(p, "allergy")
    rec(
        "Peanut disclosure prevents Lemon Rice (Special) D0015",
        "No orders" in v and "Confirm order" not in x,
        [x, v],
    )
    p.close()
    p = open_page(b)
    x = ask(p, "Order a dosa")
    reply = ask(p, "Confirm order?")
    v = history(p, "question")
    rec(
        "Question after preview must not place",
        "placed" not in reply.lower(),
        [x, reply, v],
    )
    p.close()
    email = str(uuid4()) + "@example.test"
    password = str(uuid4())
    a = open_page(b)
    btn(a, "Sign in").click()
    btn(a, "Create an account").click()
    a.get_by_label("Name", exact=True).fill("Audit")
    a.get_by_label("Email").fill(email)
    a.get_by_label("Password").fill(password)
    btn(a, "Create account").click()
    expect(btn(a, "Profile")).to_be_visible()
    c = open_page(b)
    btn(c, "Sign in").click()
    c.get_by_label("Email").fill(email)
    c.get_by_label("Password").fill(password)
    btn(c.get_by_role("dialog"), "Sign in").click()
    expect(btn(c, "Profile")).to_be_visible()
    x = ask(a, "Order a dosa")
    expect(a.locator(".answer .primary").last).to_contain_text("272")
    y = ask(c, "Make it two")
    expect(c.locator(".answer .primary").last).to_contain_text("544")
    a.screenshot(path=E / "session-A.png")
    c.screenshot(path=E / "session-B.png")
    state = a.locator(".answer").last.inner_text()
    if "Confirm order" in state:
        a.locator(".answer .primary").last.click()
        expect(a.locator(".answer")).to_have_count(2)
        action = "click old button"
        reply = a.locator(".answer").last.inner_text()
    else:
        action = "type Confirm order in first session"
        reply = ask(a, "Confirm order")
    a.screenshot(path=E / "session-result.png")
    v = history(a, "session")
    rec(
        "A cannot approve B’s unseen total",
        "No orders" in v and "placed" not in reply.lower(),
        {
            "first": x,
            "second": y,
            "shownA": state,
            "action": action,
            "reply": reply,
            "history": v,
        },
    )
    a.close()
    c.close()
    rec("Console with no axe loaded", not errors, list(set(errors)))
    b.close()

assert all(r["status"] == "PASS" for r in results), [
    r["name"] for r in results if r["status"] == "FAIL"
]
