"""Against an isolated local or test deployment with fresh browser contexts."""
import os
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

base=os.environ.get("BASE_URL","http://127.0.0.1:3000")
expect.set_options(timeout=8000)
errors=[]
def button(page,name):
    return page.get_by_role("button",name=name,exact=True)
def browse(browser,width):
    browser_context_timeout = 7500
    page=browser.new_page(viewport={"width":width,"height":900})
    page.set_default_timeout(browser_context_timeout)
    page.on("pageerror",lambda exc: errors.append(str(exc)))
    page.goto(base,wait_until="domcontentloaded",timeout=30000)
    # The orders event stream intentionally remains open.
    expect(page.locator(".dish").first).to_be_visible()
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    return page

def price_breakdown(receipt):
    amounts=receipt.get_by_role("group",name="Price breakdown")
    expect(amounts).to_be_visible()
    values={}
    for row in amounts.locator(".between").all():
        label,amount=row.locator("small").all_text_contents()
        values[label]=int(amount.replace("−","").removeprefix("₹"))
    assert values["Subtotal"]>0
    total=values["Subtotal"]+values["Delivery fee"]+values["Tax"]-values["Discount"]
    expect(receipt.locator(".total strong").last).to_have_text("₹"+str(total))
    expect(receipt).to_contain_text("No money is collected")
    return values

def combined_filters(browser):
    page=browse(browser,1280)
    for sort in ["price","rating","eta","prep","recommended"]:
        button(page,"Filters").click()
        page.get_by_role("combobox",name="Cuisine").select_option("South Indian")
        page.get_by_label("Minimum restaurant rating").fill("4")
        page.get_by_label("Max price").fill("300")
        page.get_by_label("Sort by").select_option(sort)
        with page.expect_response(lambda r:r.url.endswith("/api/restaurants/search") and r.request.post_data_json.get("sort")==sort) as response:
            button(page,"Show results").click()
        result=response.value.json()
        dishes=result["dishes"]
        assert len(dishes)>1 and result["restaurants"]
        assert all(d["price"]<=300 for d in dishes)
        assert all(r["rating"]>=4 and r["cuisine"]=="South Indian" and r["is_open"] for r in result["restaurants"])
        if sort!="recommended":
            scores=[d[sort] if sort!="prep" else d["prep_minutes"]+d["etaDetail"]["preparationDelayMinutes"] for d in dishes]
            assert scores==sorted(scores,reverse=sort=="rating")
        expect(page.locator(".dishTitle").first).to_have_attribute("title",dishes[0]["name"])
    first=dishes[0]
    page.locator(".dish .photoBtn").first.click()
    detail=page.get_by_role("dialog")
    for label in [first["name"], "Recipe ingredients unavailable", "Listed allergens — " + (", ".join(first["allergens"]) or "None listed"), first["foodEvidence"]["notice"], f'{first["prep_minutes"]} min prep']:
        expect(detail).to_contain_text(label)
    with page.expect_response(lambda r:r.url.endswith("/api/menu")) as menu:
        detail.get_by_text("View menu",exact=False).click()
    result=menu.value.json()
    r=result["restaurant"]
    assert r["id"]==first["restaurant_id"]
    for label in [r["name"],r["city"],r["cuisine"],f'★ {r["rating"]:g}',r["open_hours"],"Delivers to your city",result["dishes"][0]["name"].split(" (")[0]]:
        expect(detail).to_contain_text(label)
    expect(detail.locator(".dish")).to_have_count(len(result["dishes"]))
    button(page,"Close").click()
    print("PASS menu identity, hours, coverage, rating, allergens and unknown recipe")
    button(page,"Filters").click()
    page.get_by_label("Max price").fill("1")
    button(page,"Show results").click()
    expect(page.get_by_text("No dishes match those filters.",exact=False)).to_be_visible()
    button(page,"Reset").click()
    expect(page.locator(".dish").first).to_be_visible()
    page.close()
    print("PASS combined restaurant filters, five sort choices and empty-result recovery")

def workflow(browser,width):
    page=browse(browser,width)
    page.locator(".dish .photoBtn").first.click()
    expect(page.get_by_role("dialog")).to_contain_text("Listed allergens")
    button(page,"Close").click()
    button(page,"Veg only").click()
    expect(page.get_by_role("heading",name="Matching dishes")).to_be_visible()
    page.locator(".dish .add").first.click()
    button(page,"Cart 1").click()
    page.get_by_role("button",name="Review order").click()
    approve=page.get_by_role("button",name="Confirm order")
    expect(approve).to_be_visible()
    expect(page.locator(".answer").last).to_contain_text("within five minutes")
    preview=price_breakdown(page.locator(".answer").last.locator(".receipt"))
    approve.click()
    expect(page.locator(".tracker").last).to_contain_text("placed")
    button(page,"Cancel order").click()
    button(page,"Confirm cancellation").click()
    expect(page.locator(".tracker").last).to_contain_text("cancelled")
    button(page,"Orders").click()
    expect(page.get_by_role("dialog")).to_contain_text("cancelled")
    assert price_breakdown(page.locator("dialog .receipt").first)==preview
    button(page,"Close").click()
    page.reload()
    button(page,"Spicy under ₹300").click()
    expect(page.locator(".answer .dish").first).to_be_visible()
    page.get_by_label("Message Genie").fill("Add the first one")
    button(page,"Send to Genie").click()
    expect(approve).to_be_visible()
    page.locator(".answer .trace summary").last.click()
    expect(page.locator(".answer").last).to_contain_text("preview_order")
    page.close()
    print("PASS ordering, confirmation, cancellation, reload and agent",width)

def membership(browser):
    page=browse(browser,1280)
    button(page,"Sign in").click()
    button(page,"Create an account").click()
    page.get_by_label("Name",exact=True).fill("Dev")
    email=str(uuid4())+"@example.test"
    password=str(uuid4())
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill(password)
    button(page,"Create account").click()
    button(page,"Profile").click()
    for diet,description in [("nonveg","Includes vegetarian, egg and non-vegetarian listings."),("veg","Egg dishes are excluded."),("eggetarian","Includes vegetarian and egg dishes."),("jain","Requires both vegetarian classification and an explicit Jain-friendly flag.")]:
        page.get_by_role("combobox",name="Diet").select_option(diet)
        expect(page.get_by_role("dialog")).to_contain_text(description)
        expect(page.get_by_role("dialog")).to_contain_text("Allergen exclusions still apply.")
    print("PASS four inspectable diet definitions and allergen independence")
    page.get_by_label("Delivery city").select_option("Delhi")
    page.get_by_label("Order limit").fill("725")
    button(page,"Add address").click()
    page.get_by_label("Address 1",exact=True).fill("Test entrance")
    button(page,"dairy").click()
    button(page,"Save preferences").click()
    expect(page.get_by_role("dialog")).not_to_be_visible()
    page.reload()
    button(page,"Profile").click()
    expect(page.get_by_label("Delivery city")).to_have_value("Delhi")
    expect(page.get_by_label("Order limit")).to_have_value("725")
    expect(page.get_by_label("Address 1",exact=True)).to_have_value("Test entrance")
    expect(button(page,"dairy")).to_have_attribute("aria-pressed","true")
    expect(page.get_by_role("combobox",name="Diet")).to_have_value("jain")
    page.get_by_text("Account recovery", exact=True).click()
    page.get_by_label("Current password", exact=True).fill(password)
    button(page,"Generate recovery code").click()
    code = page.get_by_label("Your recovery code").input_value()
    assert len(code) == 43
    button(page,"Sign out").click()
    button(page,"Sign in").click()
    button(page,"Recover with a saved code").click()
    page.get_by_label("Email").fill(email)
    page.get_by_label("Recovery code").fill(code)
    password = str(uuid4())
    page.get_by_label("New password").fill(password)
    button(page,"Reset password").click()
    expect(page.get_by_role("status").filter(has_text="Password reset")).to_be_visible()
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill(password)
    button(page.get_by_role("dialog"),"Sign in").click()
    button(page,"Profile").click()
    expect(page.get_by_role("combobox",name="Diet")).to_have_value("jain")
    expect(button(page,"dairy")).to_have_attribute("aria-pressed","true")
    page.close()
    print("PASS registration, preferences and returning user")
def dashboard(browser):
    page=browse(browser,1280)
    button(page,"Genie Bench").click()
    modal=page.get_by_role("dialog")
    expect(modal).to_contain_text("40 passed")
    page.get_by_label("Result",exact=True).select_option("0")
    page.get_by_label("Search traces").fill("office")
    cases=modal.locator('details[id^="bench-case-"]')
    expect(cases).to_have_count(1)
    cases.locator(":scope > summary").click()
    cases.get_by_text("Structured evidence JSON",exact=True).click()
    expect(cases.locator("pre")).to_contain_text("search_restaurants")
    page.close()
    print("PASS dashboard filter, full-text search and trace view")

def group(browser):
    host=browse(browser,1280)
    host.locator(".dish .add").first.click()
    button(host,"Cart 1").click()
    button(host,"Start group order").click()
    invitation=host.locator("dialog input[readonly]").input_value()
    guest=browser.new_page()
    guest.goto(invitation)
    button(guest,"Suggest").first.click()
    expect(guest.get_by_role("status")).to_contain_text("Sent to host")
    button(host,"Accept").click()
    expect(host.locator("header .cartBtn b")).to_have_text("2")
    guest.close()
    host.close()
    print("PASS two-session group proposal and host acceptance")

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    try:
        workflow(browser,1440)
        workflow(browser,390)
        membership(browser)
        combined_filters(browser)
        dashboard(browser)
        group(browser)
        assert not errors,errors
    finally:
        browser.close()
