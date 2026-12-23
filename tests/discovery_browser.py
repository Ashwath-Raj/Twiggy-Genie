"""Exercise all three discovery modes through the production browser UI and actual file inputs."""
import base64
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
expect.set_options(timeout=45000)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    try:
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(base)
        page.get_by_role("button", name="Workspace tools").click()
        page.get_by_role("button", name="Find food by text, photo or menu").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Describe your dish").fill("steamed rice cakes")
        dialog.get_by_role("button", name="Find dishes").click()
        expect(dialog.locator(".dish").first).to_contain_text("Idli")
        dialog.get_by_role("button", name="Explore Idli Sambar connections").click()
        expect(dialog.get_by_text("Food graph", exact=True)).to_be_visible()
        dialog.get_by_label("Search with").select_option("menu")
        dialog.locator('input[type="file"]').set_input_files(str(Path("data/discovery/sample-menu.png").resolve()))
        dialog.get_by_role("button", name="Find dishes").click()
        expect(dialog.locator(".dish").first).to_contain_text("Masala Dosa")
        dialog.get_by_label("Search with").select_option("photo")
        # Real reference crop with a different encoding and resolution, submitted as an image file.
        png = page.evaluate("""async () => {
          const image = new Image(); image.src = '/food1.webp'; await image.decode();
          const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 170;
          canvas.getContext('2d').drawImage(image, 768, 0, 384, 256, 0, 0, 256, 170);
          return canvas.toDataURL('image/png').split(',')[1]
        }""")
        dialog.locator('input[type="file"]').set_input_files({"name": "lunch.png", "mimeType": "image/png", "buffer": base64.b64decode(png)})
        dialog.get_by_role("button", name="Find dishes").click()
        expect(dialog.locator(".dish").first).to_contain_text("Masala Dosa")
        dialog.locator(".dish .add").first.click()
        expect(dialog.locator(".dish .step").first).to_be_visible()
        dialog.get_by_role("button", name="Close", exact=True).click()
        page.get_by_role("button", name="Cart, 1 items").click()
        expect(page.get_by_role("dialog")).to_contain_text("Masala Dosa")
        assert not errors, errors
        print("Browser verified text and graph, menu OCR, food-photo upload, and matching cart line.")
    finally:
        browser.close()
