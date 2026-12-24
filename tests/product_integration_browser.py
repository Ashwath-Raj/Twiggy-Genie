"""Exercise graph traversal and OCR transcription review on a disposable local storefront."""
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
expect.set_options(timeout=30000)

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    try:
        page = browser.new_page(viewport={"width": 1360, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base)
        page.get_by_role("button", name="Workspace tools").click()
        page.get_by_role("button", name="Find food by text, photo or menu").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_text("Explore the knowledge graph", exact=True).click()
        graph = dialog.get_by_role("region", name="Knowledge graph explorer")
        graph.get_by_label("Graph search").fill("D0001")
        graph.get_by_role("button", name="Search graph", exact=True).click()
        expect(graph.get_by_role("status")).to_contain_text("relationships")
        graph.get_by_role("button", name="Mysore Masala Dosa", exact=True).first.click()
        expect(graph.get_by_role("status")).to_contain_text("relationships")
        expect(graph.get_by_text("Relationships and sources", exact=True)).to_be_visible()

        dialog.get_by_label("Search with").select_option("menu")
        dialog.get_by_label("Save transcription for review").check()
        dialog.locator('input[type="file"]').set_input_files(
            str(Path("data/discovery/sample-menu.png").resolve())
        )
        dialog.get_by_role("button", name="Find dishes", exact=True).click()
        expect(dialog.get_by_role("button", name="Save transcription review")).to_be_visible()
        scan = dialog.get_by_role("region", name="Saved menu scans")
        scan.get_by_role("button", name="Add transcription row").click()
        scan.get_by_label("Dish name", exact=True).last.fill("Reviewed test row")
        scan.get_by_role("button", name="Save transcription review").click()
        expect(scan.get_by_role("status").filter(has_text="Transcription review saved")).to_be_visible()
        scan.get_by_role("button", name="Delete saved scan").click()
        expect(scan.get_by_text("No saved scans.", exact=True)).to_be_visible()
        assert not errors, errors
        print("PASS browser graph traversal and private OCR review/save/delete")
    finally:
        browser.close()
