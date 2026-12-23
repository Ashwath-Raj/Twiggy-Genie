"""Record the isolated digital twin from the real operator workspace."""

from playwright.sync_api import expect


def digital_twin(d):
    d.page.get_by_role("button", name="Workspace tools").click()
    d.page.get_by_role("button", name="Digital twin", exact=True).click()
    panel = d.page.get_by_role("dialog", name="Digital twin")
    expect(panel.get_by_role("combobox", name="Scenario", exact=True)).to_be_visible()
    return panel


def simulate_delivery(d):
    panel = digital_twin(d)
    d.step("Seeded simulated delivery", "A synthetic customer uses the real checkout API in an isolated catalogue.")
    panel.get_by_role("button", name="Run scenario", exact=True).click()
    result = panel.get_by_role("heading", name="Scenario report")
    expect(result).to_be_visible(timeout=45000)
    result.scroll_into_view_if_needed()
    d.step("Preparation and travel delays", "The clock advances through the real order lifecycle and holds at both delay boundaries.")
    delivery = panel.get_by_text("DELIVERED expected", exact=False)
    expect(delivery).to_be_visible()
    delivery.scroll_into_view_if_needed()
    d.hold(2400)


def compare_scenarios(d):
    panel = digital_twin(d)
    d.step("Replay a stock change", "Both local Genie profiles see the same seeded dish and inventory event.")
    panel.get_by_role("combobox", name="Scenario", exact=True).select_option("depletion")
    panel.get_by_role("combobox", name="Comparison profile", exact=True).select_option("catalogue")
    panel.get_by_role("button", name="Run scenario", exact=True).click()
    result = panel.get_by_role("heading", name="Scenario report")
    expect(result).to_be_visible(timeout=45000)
    result.scroll_into_view_if_needed()
    d.step("Compare policy decisions", "Every profile must block the stale checkout and produce zero receipts.")
    entries = panel.get_by_text("Expected outcome · 0 receipts", exact=False)
    expect(entries).to_have_count(2)
    panel.get_by_text("Receipt reconciliation", exact=True).first.scroll_into_view_if_needed()
    d.hold(1800)
    entries.last.scroll_into_view_if_needed()
    d.hold(2000)
