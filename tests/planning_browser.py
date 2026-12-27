"""Exercise user-visible plan, reminder, group and receipt flows against an isolated deployment."""
import os
from datetime import datetime, timedelta, timezone
from playwright.sync_api import expect, sync_playwright


BASE = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
INDIA = timezone(timedelta(hours=5, minutes=30))
FUTURE = datetime.now(INDIA) + timedelta(days=2)
expect.set_options(timeout=12000)


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def planning(page, section):
    button(page, "Workspace tools").click()
    button(page, "Meal plans, schedules, shared carts and spending").click()
    button(page, section).click()


def open_user(browser, errors):
    page = browser.new_page(viewport={"width": 1280, "height": 880})
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(BASE)
    expect(page.locator(".dish").first).to_be_visible()
    return page


def checkout(page):
    page.get_by_role("button", name="Review order").click()
    page.get_by_role("button", name="Confirm order").click()
    expect(page.locator(".tracker").last).to_contain_text("placed")


def test_plans(browser, errors):
    host = open_user(browser, errors)
    planning(host, "Meal plans")
    host.get_by_label("Plan name").fill("Office lunches")
    host.get_by_label("Start date").fill(FUTURE.date().isoformat())
    host.get_by_label("Duration").select_option("7")
    host.get_by_label("Total plan budget").fill("5000")
    host.get_by_label("Portions per meal").fill("2")
    host.get_by_label("Max preparation").fill("40")
    host.get_by_label("Max repeats per dish family").fill("2")
    button(host, "Generate meal plan").click()
    expect(host.get_by_role("heading", name="Office lunches")).to_be_visible()
    expect(button(host, "Substitute")).to_have_count(7)
    button(host, "Substitute").first.click()
    expect(host.get_by_label("Alternative dish")).to_be_visible()
    button(host, "Replace meal").click()
    expect(host.get_by_label("Alternative dish")).to_have_count(0)
    button(host, "Schedule draft").first.click()
    host.get_by_label("Draft name").fill("Lunch reminder")
    host.get_by_label("Review time").fill(FUTURE.strftime("%Y-%m-%dT12:00"))
    host.get_by_label("Recurrence").select_option("weekly")
    button(host, "Save scheduled draft").click()
    expect(button(host, "Save scheduled draft")).to_have_count(0)
    button(host, "Scheduled drafts").click()
    host.get_by_label("Show due reminders").check()
    button(host, "Save reminder preferences").click()
    expect(host.get_by_text("Lunch reminder", exact=True)).to_be_visible()
    button(host, "Review in cart").click()
    expect(button(host, "Cart 2")).to_be_visible()
    checkout(host)
    planning(host, "Spending")
    expect(host.get_by_role("dialog")).to_contain_text("1 order ·")
    host.get_by_label("Period", exact=True).select_option("day")
    expect(host.get_by_role("dialog")).to_contain_text("Insufficient history for a forecast")
    host.get_by_label("Additional spending scenario").fill("150")
    button(host, "Compare scenario").click()
    expect(host.get_by_role("status").filter(has_text="With ₹150 added")).to_contain_text("at least")
    host.get_by_label("Period", exact=True).select_option("month")
    expect(host.get_by_role("dialog")).to_contain_text("1 order ·")
    expect(host.get_by_role("dialog")).to_contain_text("per item")
    host.close()
    print("PASS browser weekly plan, substitution, recurring draft, confirmation and spending")


def test_groups(browser, errors):
    host = open_user(browser, errors)
    guest = open_user(browser, errors)
    planning(host, "Shared groups")
    host.get_by_label("Restaurant", exact=True).select_option("R001")
    button(host, "Create group").click()
    code = host.get_by_label("Share this code").input_value()
    planning(guest, "Shared groups")
    guest.get_by_label("Invitation code", exact=True).fill(code)
    guest.get_by_label("Joining contribution limit").fill("5")
    button(guest, "Join group").click()
    expect(button(guest, "Save contribution")).to_be_disabled()
    guest.get_by_label("Your dish", exact=True).select_option("D0001")
    button(guest, "Save contribution").click()
    expect(guest.get_by_role("alert")).to_contain_text("budget")
    guest.get_by_label("Update your limit").fill("900")
    button(guest, "Save limit").click()
    expect(guest.get_by_role("alert")).to_have_count(0)
    expect(guest.get_by_label("Your dish", exact=True)).to_have_value("D0001")
    button(guest, "Save contribution").click()
    expect(host.get_by_text("1 × Mysore Masala Dosa", exact=False).first).to_be_visible()
    button(host, "Lock shared cart").click()
    expect(guest.get_by_text("Shared cart · locked")).to_be_visible()
    expect(button(guest, "Save contribution")).to_have_count(0)
    button(host, "Review group in cart").click()
    checkout(host)
    expect(guest.get_by_text("Shared cart · ordered")).to_be_visible()
    button(guest, "Spending").click()
    expect(guest.get_by_role("heading", name="Your group contributions · ₹343")).to_be_visible()
    host.close()
    guest.close()
    print("PASS browser two-session shared cart, budget enforcement, locking, organizer checkout and participant receipt allocation")


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    errors = []
    try:
        test_plans(browser, errors)
        test_groups(browser, errors)
        assert not errors, errors
    finally:
        browser.close()
