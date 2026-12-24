"""Record sign-in and receipts after a real isolated database restore."""
import os
import secrets
import subprocess

from playwright.sync_api import expect


def encrypted_restore(d):
    email = "restore-demo-" + secrets.token_hex(4) + "@example.invalid"
    password = secrets.token_urlsafe(24)
    d.token = d.api("register", body={
        "email": email, "password": password, "profile": {
            "name": "Restore demo", "city": "Bengaluru", "diet": "veg",
            "allergens": [], "budget": 900,
        },
    })["token"]
    receipt = d.seed_order("D0001")
    archive = d.destination / "fixture.backup"
    target = d.destination / "restored.sqlite"
    key = d.destination / "demo.key"
    for command in [
        ("keygen", key),
        ("create", d.database, archive, key),
        ("restore", archive, target, key),
    ]:
        subprocess.run(["node", "server/backup.ts", *[str(arg) for arg in command]],
                       check=True, capture_output=True, timeout=50)
    assert b"SQLite format" not in archive.read_bytes()[:96]
    d.step("Restore an encrypted snapshot into a fresh database",
           "The backup key and database contents are kept off screen.")
    fixture = """
      import {makeApp} from './server/app.ts'
      const listener = makeApp().listen(0, '127.0.0.1', () => console.log(listener.address().port))
    """
    env = {**os.environ, "DB_PATH": str(target), "QUIET": "1",
           "OPENAI_API_KEY": "", "GENIE_SECONDARY_API_KEY": ""}
    app = subprocess.Popen(["node", "--input-type=module", "-e", fixture], env=env,
                           text=True, stdout=subprocess.PIPE)
    try:
        port = int(app.stdout.readline().strip())
        d.page.goto(f"http://127.0.0.1:{port}", wait_until="domcontentloaded")
        expect(d.page.locator(".dish").first).to_be_visible()
        d.button("Sign in").click()
        panel = d.page.get_by_role("dialog")
        panel.get_by_label("Email").fill(email)
        panel.get_by_label("Password", exact=True).fill(password)
        panel.get_by_role("button", name="Sign in", exact=True).click()
        expect(d.button("Profile")).to_be_visible()
        d.button("Orders").click()
        expect(d.page.get_by_role("dialog").locator(".tracker").first).to_be_visible()
        restored_token = d.page.evaluate("sessionStorage.getItem('twiggy')")
        from showcase import request
        orders = request(f"http://127.0.0.1:{port}", "orders", restored_token)
        assert orders[0]["order_id"] == receipt["order_id"]
        d.step("Sign in after restore and open the original receipt",
               "The account and order ID match the saved snapshot.")
    finally:
        app.terminate()
        app.wait(timeout=10)
