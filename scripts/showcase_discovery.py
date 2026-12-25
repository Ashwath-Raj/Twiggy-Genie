"""Record real text, multilingual OCR, and independent-photo catalogue discovery."""

from pathlib import Path
from playwright.sync_api import expect

FIXTURES = Path("tests/fixtures/discovery")


def open_discovery(d):
    d.tool("Find food by text, photo or menu")
    return d.page.get_by_role("dialog")


def hybrid(d):
    dialog = open_discovery(d)
    dialog.get_by_label("Describe your dish").fill("steamed rice cakes")
    dialog.get_by_role("button", name="Find dishes").click()
    expect(dialog.locator(".dish").first).to_contain_text("Idli")
    expect(dialog.get_by_text("Fused rank signal", exact=False).first).to_be_visible()
    d.step("Search by a food description", "Full-text and semantic candidates pass structured policy filters.")
    dialog.get_by_role("button", name="Explore Idli Sambar connections").click()
    expect(dialog.get_by_text("Food graph", exact=True)).to_be_visible()
    expect(dialog.get_by_text("Recipe ingredients are unavailable.", exact=False)).to_be_visible()
    d.step("Inspect food relationships", "Menu declarations and glossary references have separate sources.")


def multilingual_menu(d):
    dialog = open_discovery(d)
    dialog.get_by_label("Search with").select_option("menu")
    dialog.get_by_label("Menu text language").select_option("auto")
    dialog.locator('input[type="file"]').set_input_files(str((FIXTURES / "menu-tamil.png").resolve()))
    expect(dialog.get_by_role("img",name="Uploaded menu screenshot")).to_be_visible()
    d.step("Upload a mixed Tamil and English menu", "Text recognition runs locally with pinned language packs.")
    dialog.get_by_role("button", name="Find dishes").click()
    expect(dialog.get_by_text("Recognized scripts · Tamil, Latin", exact=True)).to_be_visible(timeout=25000)
    expect(dialog.locator(".dish").first).to_contain_text("Masala Dosa")
    dialog.get_by_text("Recognized menu text", exact=True).click()
    expect(dialog.locator("pre")).to_contain_text("எலுமிச்சை சாதம்")
    d.step("Read scripts and find live menu items", "Matched names are checked against current dish availability and preferences.")
    source = d.context.new_page()
    source.set_content("""
        <style>body{font:26px Arial;margin:44px} article:first-of-type{break-after:page}
        .columns{display:grid;grid-template-columns:1fr 1fr;gap:70px}</style>
        <article><div class="columns"><section><h3>Breakfast:</h3>
        <p>Masala Dosa INR 120</p><p>Idli Sambar INR 90</p></section>
        <section><h3>Bowls:</h3><p>Quinoa Salad USD 9.50</p>
        <p>Paneer Tikka Salad INR 230</p></section></div></article>
        <article><h3>Dinner:</h3><p>Dal Makhani INR 220</p><p>Veg Thali INR 260</p></article>
    """)
    path = d.destination / "two-page-menu.pdf"
    source.pdf(path=str(path),format="A4")
    source.close()
    dialog.get_by_label("Menu text language").select_option("eng")
    dialog.get_by_label("Save transcription for review").check()
    dialog.locator('input[type="file"]').set_input_files(str(path))
    dialog.get_by_role("button",name="Find dishes").click()
    expect(dialog.get_by_role("button",name="Save transcription review")).to_be_visible(timeout=45000)
    scans = dialog.get_by_role("region",name="Saved menu scans")
    expect(scans.get_by_text("Page 2 · Column 1",exact=False).first).to_be_visible()
    d.step("Review a two-page PDF with separate columns", "Each extracted price keeps its page and column evidence.")


def independent_photo(d):
    dialog = open_discovery(d)
    dialog.get_by_label("Search with").select_option("photo")
    dialog.locator('input[type="file"]').set_input_files(str((FIXTURES / "dosa.jpg").resolve()))
    expect(dialog.get_by_role("img",name="Uploaded food photo")).to_be_visible()
    d.step("Upload an independent food photograph", "Masala dosa sambar by Arvind2222 · Wikimedia Commons · CC BY-SA 4.0")
    dialog.get_by_role("button", name="Find dishes").click()
    expect(dialog.locator(".dish").first).to_contain_text("Masala Dosa", timeout=35000)
    expect(dialog.get_by_text("Visual similarity estimate", exact=False).first).to_be_visible()
    d.step("Review similar catalogue dishes", "An image match is limited to visual similarity. Eligibility comes from the live menu.")
    dialog.locator('input[type="file"]').set_input_files(str((FIXTURES / "traffic-light.jpg").resolve()))
    dialog.get_by_role("button", name="Find dishes").click()
    expect(dialog.get_by_text("No close catalogue image match.", exact=False)).to_be_visible()
    expect(dialog.locator(".dish")).to_have_count(0)
    d.step("No close match", "Traffic light by Raizkgh · Wikimedia Commons · CC0. No dish was suggested.")
