"""Exercise the restaurant editor and account memory using an isolated local database."""
import json
import os
import secrets
import sqlite3
import uuid
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

base=os.environ["BASE_URL"]
assert base.startswith("http://127.0.0.1:")
database=Path(os.environ["DB_PATH"]).resolve(strict=True)
email=f"operator-{uuid.uuid4().hex}@example.invalid"
def post(path,data,token=""):
    return json.load(urlopen(Request(base+"/api/"+path,data=json.dumps(data).encode(),headers={"Content-Type":"application/json","Authorization":"Bearer "+token})))
profile={"name":"Demo operator","city":"Bengaluru","allergens":[],"diet":"nonveg","budget":1800}
token=post("register",{"email":email,"password":secrets.token_urlsafe(20),"profile":profile})["token"]
dish=post("restaurants/search",{"limit":1},token)["dishes"][0]
with sqlite3.connect(database) as db:
    uid=db.execute("SELECT id FROM users WHERE email=?",(email,)).fetchone()[0]
    db.execute("INSERT INTO restaurant_operators VALUES(?,?)",(uid,dish["restaurant_id"]))
post("cart/items",{"dish_id":dish["id"],"quantity":1},token)
preview=post("orders/preview",{},token)
receipt=post("orders",{"confirmation_id":preview["confirmation_id"]},token)
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page()
    page.add_init_script("sessionStorage.setItem('twiggy',"+json.dumps(token)+");sessionStorage.setItem('member','yes')")
    page.goto(base)
    tools=page.get_by_role("button",name="Workspace tools",exact=True)
    tools.click()
    page.get_by_role("button",name="Manage restaurant operations").click()
    expect(page.get_by_text(receipt["order_id"],exact=False)).to_be_visible()
    page.get_by_label("Menu item").select_option(dish["id"])
    page.get_by_label("Units available",exact=False).fill("12")
    page.get_by_role("button",name="Update stock",exact=True).click()
    page.get_by_text("Operator activity",exact=True).click()
    expect(page.get_by_text("inventory set",exact=False).first).to_be_visible()
    page.get_by_role("button",name="Close",exact=True).click()
    tools.click()
    page.get_by_role("button",name="Inspect and edit preference memory").click()
    expect(page.get_by_text("Inferred from 1 order",exact=False).first).to_be_visible()
    page.get_by_role("button",name="Delete preference memory",exact=True).click()
    page.get_by_role("button",name="Confirm deletion",exact=True).click()
    expect(page.get_by_text("No stored preferences.")).to_be_visible()
    page.reload()
    page.get_by_role("button",name="Orders",exact=True).click()
    expect(page.get_by_role("dialog")).to_contain_text(dish["name"])
    browser.close()
print("PASS scoped restaurant stock update, audit trail, stored memory erasure and retained receipt")
