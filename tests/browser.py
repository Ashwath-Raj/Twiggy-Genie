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
    page.goto(base)
    # The orders event stream intentionally remains open.
    expect(page.locator(".dish").first).to_be_visible()
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    return page

def workflow(browser,width):
    page=browse(browser,width)
    page.locator(".dish .photoBtn").first.click()
    expect(page.get_by_role("dialog")).to_contain_text("Listed allergens")
    button(page,"Close").click()
    button(page,"Veg only").click()
    expect(page.get_by_role("heading",name="Matching dishes")).to_be_visible()
    page.locator(".dish .add").first.click()
    button(page,"Cart, 1 items").click()
    page.get_by_role("button",name="Review order").click()
    approve=page.get_by_role("button",name="Confirm order")
    expect(approve).to_be_visible()
    expect(page.locator(".answer").last).to_contain_text("within five minutes")
    approve.click()
    expect(page.locator(".tracker").last).to_contain_text("placed")
    button(page,"Cancel order").click()
    button(page,"Confirm cancellation").click()
    expect(page.locator(".tracker").last).to_contain_text("cancelled")
    button(page,"Orders").click()
    expect(page.get_by_role("dialog")).to_contain_text("cancelled")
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
    page.get_by_role("combobox",name="Diet").select_option("jain")
    button(page,"dairy").click()
    button(page,"Save preferences").click()
    expect(page.get_by_role("dialog")).not_to_be_visible()
    button(page,"Profile").click()
    expect(page.get_by_role("combobox",name="Diet")).to_have_value("jain")
    button(page,"Sign out").click()
    button(page,"Sign in").click()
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
    button(host,"Cart, 1 items").click()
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
        dashboard(browser)
        group(browser)
        assert not errors,errors
    finally:
        browser.close()
