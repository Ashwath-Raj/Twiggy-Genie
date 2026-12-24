"""Exercise graph traversal and OCR transcription review on a disposable local storefront."""
import os
import tempfile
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
        with tempfile.TemporaryDirectory() as directory:
            menu = Path(directory) / "menu.pdf"
            source = browser.new_page()
            source.set_content("""
              <style>body{font:26px Arial;margin:46px} article:first-of-type{break-after:page}
              .columns{display:grid;grid-template-columns:1fr 1fr;gap:65px} p{margin:16px 0}</style>
              <article><div class="columns"><section><h3>Breakfast:</h3>
              <p>Masala Dosa INR 120</p><p>Idli Sambar INR 90</p></section>
              <section><h3>Bowls:</h3><p>Quinoa Salad USD 9.50</p>
              <p>Paneer Tikka Salad INR 230</p></section></div></article>
              <article><h3>Dinner:</h3><p>Dal Makhani INR 220</p><p>Veg Thali INR 260</p></article>
            """)
            source.pdf(path=str(menu), format="A4")
            source.close()
            dialog.locator('input[type="file"]').set_input_files(str(menu))
            with page.expect_response(lambda response: "/discovery/menu/document" in response.url, timeout=60000) as upload:
                dialog.get_by_role("button", name="Find dishes", exact=True).click()
            result = upload.value.json()
            assert upload.value.ok, result
            assert len(result["menu"]["pages"]) == 2, result
            entries = result["menu"]["entries"]
            assert any(row["regions"][0]["page"] == 2 for row in entries), entries
            assert any(row["regions"][0]["column"] == 2 for row in entries), entries
            expect(scan.get_by_role("button", name="Save transcription review")).to_be_visible()
            scan.get_by_text("Original OCR text and scan checksum", exact=True).click()
            expect(scan.get_by_text("Page 2", exact=False).first).to_be_visible()
            scan.get_by_role("button", name="Delete saved scan").click()
            expect(scan.get_by_text("No saved scans.", exact=True)).to_be_visible()
        assert not errors, errors
        print("PASS browser graph traversal and private OCR review, multi-column PDF, page provenance and deletion")
    finally:
        browser.close()
