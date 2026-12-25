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
    d.step("Replay an overnight closing boundary", "Both local profiles review the same meal at 01:59 India time.")
    panel.get_by_role("combobox", name="Scenario", exact=True).select_option("hours")
    panel.get_by_role("combobox", name="Comparison profile", exact=True).select_option("catalogue")
    panel.get_by_role("button", name="Run scenario", exact=True).click()
    result = panel.get_by_role("heading", name="Scenario report")
    expect(result).to_be_visible(timeout=45000)
    result.scroll_into_view_if_needed()
    d.step("Compare policy decisions", "At 02:00 both profiles must respect closing time and produce zero receipts.")
    entries = panel.get_by_text("Expected outcome · 0 receipts", exact=False)
    expect(entries).to_have_count(2)
    panel.get_by_text("Receipt reconciliation", exact=True).first.scroll_into_view_if_needed()
    d.hold(1800)
    entries.last.scroll_into_view_if_needed()
    d.hold(2000)
    with d.page.expect_download() as item:
        panel.get_by_role("button", name="Export scenario report", exact=True).click()
    assert item.value.suggested_filename.startswith("twiggy-scenario-")
    d.step("Export the reproducible scenario report", "The JSON report includes the seed, fixture and policy trace.")

    panel.get_by_role("combobox",name="Scenario",exact=True).select_option("composed")
    add = panel.get_by_role("button",name="Add event",exact=True)
    add.click()
    add.click()
    panel.get_by_role("combobox",name="Disruption",exact=True).first.select_option("outage")
    panel.get_by_label("Priority",exact=True).first.fill("9")
    panel.get_by_role("combobox",name="Disruption",exact=True).last.select_option("price")
    panel.get_by_role("combobox",name="Depends on",exact=True).last.select_option("event1")
    panel.get_by_label("Scenario name").fill("MCP outage and pricing")
    panel.get_by_role("button",name="Save scenario").click()
    d.step("Compose overlapping disruptions", "An MCP outage starts before the dependent price increase at the same tick.")
    panel.get_by_role("button",name="Run scenario",exact=True).click()
    expect(panel.get_by_text("Recovery checkout",exact=False).first).to_be_visible(timeout=45000)
    panel.get_by_text("Recovery checkout",exact=False).first.scroll_into_view_if_needed()
    d.step("Recover a real isolated checkout", "The stale confirmation is rejected. A new preview commits one receipt.")
