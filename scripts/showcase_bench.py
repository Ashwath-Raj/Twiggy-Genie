"""Bench scene for the feature showcase."""
from playwright.sync_api import expect


def bench(d):
    d.tool("Evaluation results")
    panel = d.page.locator(".bench")
    expect(panel.get_by_role("heading").first).to_contain_text("/40 passed")
    expect(panel.get_by_text("PostgreSQL (PGlite)", exact=False)).to_be_visible(timeout=30000)
    d.step("Inspect a versioned 40-scenario evaluation", "The original test outcomes are preserved in the evaluation archive.")
    panel.get_by_text("Find similar failures", exact=True).click()
    panel.get_by_label("Failure description").fill("expected dish unavailable in the menu")
    panel.get_by_role("button", name="Search related failures").click()
    expect(panel.get_by_text("pgvector ·", exact=False)).to_be_visible(timeout=30000)
    expect(panel.get_by_role("button", name="Case #", exact=False).first).to_be_visible()
    d.step("Find related failures with semantic search", "Similarity helps locate cases for review.")
    panel.get_by_label("Result").select_option("0")
    row = panel.locator('details[id^="bench-case-"]').first
    expect(row).to_be_visible()
    row.locator("summary").first.click()
    row.get_by_role("button", name="Replay with isolated test account").click()
    expect(panel.get_by_role("heading").first).to_contain_text("/1 passed", timeout=60000)
    expect(panel.get_by_text("Compare 1 matched scenario", exact=True)).to_be_visible()
    panel.get_by_text("Compare 1 matched scenario", exact=True).click()
    d.step("Replay and compare the same case", "The replay uses a separate database and a single synthetic shopper.")
    replay_case = panel.locator('details[id^="bench-case-"]').first
    turn = replay_case.get_by_text("Turn 1", exact=False).first
    expect(turn).to_be_attached(timeout=20000)
    if not replay_case.evaluate("node => node.open"):
        replay_case.locator("summary").first.click()
    turn.click()
    expect(replay_case.get_by_text("Effective policy", exact=False)).to_be_visible()
    d.step("Review the replay's policy and recorded operations")
    with d.page.expect_download() as item:
        d.button("Export evaluation run").click()
    assert item.value.suggested_filename.endswith(".json")

    panel.get_by_text("Configure evaluation suite",exact=True).click()
    panel.get_by_text("Choose fixtures (0 selected)",exact=True).click()
    panel.get_by_role("checkbox").first.check()
    panel.get_by_role("button",name="Run evaluation suite").click()
    expect(panel.get_by_text("Offline safety suite",exact=False).first).to_be_visible(timeout=50000)
    d.step("Run an operator-selected fixture suite", "The worker saves the original fixtures and local configuration.")
