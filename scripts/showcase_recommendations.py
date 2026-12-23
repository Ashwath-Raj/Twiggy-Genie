"""Record weather-context ranking, price comparisons, explicit feedback and similar dishes."""

import re

from playwright.sync_api import expect


def recommendations(d):
    d.api("memory",{"kind":"price_range","value":"120–500"})
    d.tool("Meal recommendations")
    dialog = d.page.get_by_role("dialog", name="Meal recommendations")
    dialog.get_by_role("combobox",name="Meal",exact=True).select_option("lunch")
    dialog.get_by_role("combobox",name="Occasion",exact=True).select_option("family")
    dialog.get_by_role("combobox",name="Weather",exact=True).select_option("rainy")
    dialog.get_by_label("Meal budget").fill("720")
    dialog.get_by_label("Portions").fill("2")
    d.step("Set the meal context", "Family lunch · rainy weather · two portions under ₹720")
    dialog.get_by_role("button", name="Find recommendations", exact=True).click()
    expect(dialog.get_by_text("Weather context · rainy (your selection)")).to_be_visible()
    summary = dialog.get_by_role("status").filter(has_text=re.compile(r"\d+ recommendations"))
    expect(summary).not_to_contain_text(re.compile(r"^0 recommendations"))
    card = dialog.locator("article.order").first
    expect(card.get_by_text("for 2 portions", exact=False)).to_be_visible()
    expect(dialog.get_by_text("Within your saved dish-price range.",exact=False).first).to_be_visible()
    d.step("Compare live prices and reasons", "A saved price range helps ranking. The order budget still sets the ceiling.")
    d.hold(1600)

    card.get_by_role("button", name="Helpful", exact=True).click()
    expect(dialog.get_by_text("Feedback saved.", exact=True)).to_be_visible()
    dialog.get_by_role("button", name="Review saved recommendation feedback").click()
    history = dialog.get_by_role("heading", name="Saved feedback")
    expect(history).to_be_visible()
    history.scroll_into_view_if_needed()
    expect(dialog.get_by_role("button", name=re.compile("Remove feedback for"))).to_be_visible()
    d.step("Inspect saved feedback", "Helpful is an explicit preference with a date and a removal control.")
    d.hold(1600)
    dialog.get_by_role("button", name="Hide feedback history").click()

    card.get_by_role("button", name=re.compile("^Find similar to ")).click()
    expect(dialog.get_by_text("Similar dish search", exact=True)).to_be_visible()
    expect(dialog.get_by_text(re.compile("Similar menu terminology|Another menu listing")).first).to_be_visible()
    d.step("Find similar dishes", "Menu text and semantic rank retrieve alternatives that match current limits.")
    d.hold(1750)
