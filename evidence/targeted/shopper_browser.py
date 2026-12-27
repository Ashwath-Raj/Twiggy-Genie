"""Replay two review findings through the built storefront and inspect SQLite.

Use only with a fresh, disposable database. No account identifiers are printed.
"""

import json
import re
import sqlite3
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def shopper(browser, base, width):
    page = browser.new_page(viewport={"width": width, "height": 820})
    page.set_default_timeout(20000)
    page.goto(base + "/health")
    result = page.request.post(
        base + "/api/eval/token",
        data={"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 900},
    )
    assert result.status == 200
    page.evaluate("token => sessionStorage.setItem('twiggy', token)", result.json()["token"])
    page.goto(base)
    expect(page.locator(".dish").first).to_be_visible()
    page.get_by_role("button", name="Chat", exact=True).click()
    return page


def read(page):
    return page.evaluate("""async () => {
        const headers={Authorization:'Bearer '+sessionStorage.getItem('twiggy')};
        return Promise.all(['cart','orders','chat'].map(async path => {
            const response = await fetch('/api/'+path, {headers});
            if (!response.ok) throw new Error('Unexpected status '+response.status);
            return response.json()
        }))
    }""")


def send(page, message):
    n = page.locator(".answer").count()
    with page.expect_response(
        lambda r: r.url.endswith("/api/chat") and r.request.method == "POST"
    ) as response:
        if message:
            box = page.get_by_label("Message Genie")
            box.fill(message)
            box.press("Enter")
        else:
            page.get_by_role("button", name=re.compile("Confirm order.*544")).press("Enter")
    assert response.value.status == 200
    response.value.finished()
    expect(page.locator(".answer")).to_have_count(n + 1)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return read(page)


def rows(db, table):
    return db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]


def run(base, database):
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+", base)
    expect.set_options(timeout=20000)
    with (
        sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True) as db,
        sync_playwright() as pw,
    ):
        browser = pw.chromium.launch()
        prefix = "add 2 Mysore Masala Dosa under 400 each and "
        for width, limit in [(320, "500 total"), (390, "५०० कुल"), (1280, "₹500 total")]:
            page = shopper(browser, base, width)
            cart, orders, turns = send(page, "Add biriyani from Biryani Express 31")
            assert not cart["items"] and not orders and not turns[-1]["reply"].get("dishes")
            assert not turns[-1]["reply"].get("action_id")
            cart, orders, turns = send(page, prefix + limit)
            assert not cart["items"] and not orders and len(turns) == 2
            assert not turns[-1]["reply"].get("action_id")
            assert cart["limits"]["perItemPrice"] == 400 and cart["limits"]["budget"] == 500
            expect(page.get_by_role("button", name=re.compile("Confirm order"))).to_have_count(0)
            page.reload()
            expect(page.locator(".dish").first).to_be_visible()
            cart, orders, _ = read(page)
            assert not orders and not cart["items"] and cart["limits"]["budget"] == 500
            assert not any(rows(db, table) for table in ("cart", "confirmations", "orders"))
            page.close()
            print(
                "PASS packaged browser",
                width,
                "venue and total exclusions, reload, no cart, approval or order",
                flush=True,
            )
        page = shopper(browser, base, 390)
        cart, orders, _ = send(page, prefix + "544 total")
        assert not orders and cart["total"] == 544 and cart["limits"]["budget"] == 544
        expect(page.get_by_role("button", name=re.compile("Confirm order.*544"))).to_be_visible()
        assert rows(db, "confirmations") == 1 and not rows(db, "orders")
        cart, orders, _ = send(page, "500 total")
        assert not orders and cart["blocked"] and cart["total"] == 544
        expect(page.get_by_role("button", name=re.compile("Confirm order"))).to_have_count(0)
        _, orders, _ = send(page, "Confirm order")
        assert not orders and not rows(db, "orders")
        [(blocked,)] = db.execute("SELECT uid FROM cart")
        peer = shopper(browser, base, 1280)
        cart, orders, _ = send(peer, prefix + "544 total")
        assert not orders and cart["total"] == 544 and cart["items"][0]["quantity"] == 2
        assert rows(db, "cart") == 2 and not rows(db, "orders")
        expect(peer.get_by_role("button", name=re.compile("Confirm order.*544"))).to_be_visible()
        [(buyer, dish)] = db.execute(
            "SELECT uid,did FROM cart WHERE uid<>? AND uid IN (SELECT uid FROM confirmations) AND qty=2",
            (blocked,),
        )
        cart, orders, _ = send(peer, None)
        assert len(orders) == 1 and not cart["items"]
        expect(peer.locator(".tracker").last).to_be_visible()
        peer.reload()
        expect(peer.locator(".dish").first).to_be_visible()
        peer.get_by_role("button", name="Orders", exact=True).click()
        expect(peer.get_by_role("dialog")).to_contain_text("544")
        assert not read(page)[1] and len(read(peer)[1]) == 1
        [(owner, receipt)] = db.execute("SELECT uid,receipt FROM orders")
        actual = json.loads(receipt)
        assert owner == buyer and actual["total"] == 544 and actual["limits"]["budget"] == 544
        assert actual["limits"]["perItemPrice"] == 400
        [line] = actual["items"]
        assert line["id"] == dish and line["quantity"] == 2 and line["price"] == 272
        assert db.execute("SELECT uid FROM cart").fetchall() == [(blocked,)]
        assert not db.execute("SELECT 1 FROM confirmations WHERE uid=?", (owner,)).fetchall()
        print(
            "PASS packaged browser tightened approval denied, keyboard consent, one isolated ₹544 receipt, reloaded history",
            flush=True,
        )
        browser.close()


if __name__ == "__main__":
    import os

    run(os.environ["BASE_URL"], os.environ["DB_PATH"])
