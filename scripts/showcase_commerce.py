"""Independently recorded checkout and interoperable commerce features."""
import html
import json
from pathlib import Path
import subprocess

from playwright.sync_api import expect


def delivery_estimates(d):
    page = d.page
    page.locator(".dish .photoBtn").first.click()
    details = page.get_by_role("dialog", name="Dish details")
    expect(details).to_contain_text("estimated delivery")
    d.step("Live delivery range", "The estimate uses the current dish and your delivery area.")
    details.get_by_text("straight-line distance", exact=False).scroll_into_view_if_needed()
    d.step("Inspect the calculation", "Preparation, straight-line travel and a simulated uncertainty range.")
    d.hold(5500)


def receipt_and_reorder(d):
    d.seed_order()
    page = d.page
    page.get_by_role("button", name="Orders", exact=True).click()
    orders = page.get_by_role("dialog", name="Your orders")
    expect(orders.get_by_role("button", name="View order timeline")).to_be_visible()
    d.step("Read the original receipt", "The items and totals were saved at placement.")
    orders.get_by_role("button", name="View order timeline").click()
    expect(orders.get_by_label("Order timeline")).to_contain_text("placed")
    d.step("Inspect recorded order events", "The timeline comes from the durable order record.")
    orders.get_by_role("button", name="Prepare reorder").click()
    cart = page.get_by_role("dialog", name="Your cart")
    expect(cart.get_by_role("button", name="Review order", exact=False)).to_be_visible()
    d.step("Prepare a fresh cart", "The server checks current prices, availability and policy again.")
    cart.get_by_role("button", name="Review order", exact=False).click()
    expect(page.get_by_role("button", name="Confirm order", exact=False)).to_be_visible()
    d.step("Wait for approval", "Preparing a reorder does not place it.")
    d.hold(3500)


def mcp_interoperability(d):
    page = d.page
    result = subprocess.run(
        ["node", "scripts/showcase-mcp.mjs", d.base],
        cwd=Path(__file__).resolve().parents[1],
        check=True,
        capture_output=True,
        text=True,
        timeout=30,
    )
    result = json.loads(result.stdout)
    assert len(result["core"]) == 8 and result["typedCore"] == 8
    assert len(result["extensions"]) == 13
    dish = result["dish"]
    section = """
    <style>
    * { box-sizing:border-box; }
    body { background:#121914; color:#f5f8f1; font:18px system-ui; margin:0; padding:40px 60px; }
    small { color:#b4db9d; font-size:15px; letter-spacing:1px; }
    h1 { font-size:39px; margin:8px 0 16px; }
    h2 { font-size:21px; margin:0 0 13px; }
    section { background:#1e2921; border:1px solid #475d4a; border-radius:14px; padding:18px 20px; }
    .grid { display:grid; grid-template-columns:1fr 1fr; gap:13px; }
    li { margin:2px 0; line-height:1.3; }
    ul { margin:0; padding-left:20px; }
    .extensions { display:grid; grid-template-columns:1fr 1fr; gap:1px 20px; font-size:14px; }
    strong { color:#c6ef90; }
    </style>
    <small>TWIGGY GENIE · LIVE SDK TEST · STREAMABLE HTTP</small>
    <h1>MCP client session</h1>
    """
    def items(values, css=""):
        return "<ul class='" + css + "'>" + "".join("<li>" + html.escape(v) + "</li>" for v in values) + "</ul>"
    section += '<div class="grid"><section><h2>Eight required tools</h2>' + items(result["core"]) + '</section>'
    section += '<section><h2>Thirteen opt-in extensions</h2>' + items(result["extensions"], "extensions") + '</section>'
    section += '<section><h2>Actual search and ETA response</h2>'
    section += '<strong>' + html.escape(dish["name"]) + '</strong> · ' + html.escape(dish["restaurant"])
    section += f'<p>₹{dish["price"]} · {dish["range"]["earliest"]}–{dish["range"]["latest"]} min simulated delivery</p>'
    section += f'<p>Cart resource returned {result["cart"]["items"]} items · ₹{result["cart"]["total"]}</p></section>'
    section += '<section><h2>Account-scoped resources and reusable prompts</h2>'
    section += '<p>' + html.escape(" · ".join(result["resources"])) + '</p>'
    section += '<p>' + html.escape(" · ".join(result["prompts"])) + '</p></section></div>'
    page.set_content(section)
    d.step("Discover the authenticated MCP tools", "The live SDK lists the eight core tools and thirteen opt-in extensions.")
    d.hold(4200)
    d.step("Read live results and a scoped cart resource", "The SDK reads search, ETA and cart values from this local app.")
    d.hold(6200)
