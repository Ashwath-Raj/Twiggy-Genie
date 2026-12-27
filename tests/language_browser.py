"""Exercise speech selection and text policy across real page lifecycle boundaries."""
import os
from playwright.sync_api import sync_playwright, expect

base = os.environ["BASE_URL"]
expect.set_options(timeout=20000)


def exercise(browser, restart=None):
    page = browser.new_page()
    choice = page.get_by_label("Spoken input language")

    def open_chat():
        page.goto(base, wait_until="domcontentloaded")
        expect(page.locator(".dish").first).to_be_visible()
        page.get_by_role("button", name="Chat", exact=True).click()

    def send(text):
        page.get_by_label("Message Genie").fill(text)
        with page.expect_response(lambda r: r.url.endswith("/api/chat") and r.request.method == "POST") as response:
            page.get_by_role("button", name="Send to Genie").click()
        assert response.value.status == 200
        response.value.finished()
        expect(page.locator(".answer .dish").first).to_be_visible()

    open_chat()
    expect(choice).to_have_value("en-IN")
    choice.select_option("hi-IN")
    original = "शाकाहारी डोसा बिना मूंगफली और दूध ३०० रुपये से कम दिखाओ"
    send(original)
    if restart:
        restart()
    open_chat()
    expect(choice).to_have_value("hi-IN")
    expect(page.get_by_text(original, exact=True)).to_be_visible()
    send("Find dosa")
    result = page.evaluate("""async () => {
      const headers={Authorization:'Bearer '+sessionStorage.getItem('twiggy')};
      return Promise.all(['cart','orders','chat'].map(async path =>
          (await fetch('/api/'+path,{headers})).json()))
    }""")
    cart, orders, turns = result
    assert not orders and not cart["items"] and cart["limits"]["budget"] == 300
    assert sorted(cart["limits"]["allergens"]) == ["dairy", "peanut"]
    assert len(turns) == 2 and turns[0]["input"] == original
    for turn in turns:
        dishes = turn["reply"]["dishes"]
        assert dishes and all(d["veg_type"] == "veg" and d["price"] <= 300 and
                              not set(d["allergens"]).intersection({"dairy", "peanut"}) for d in dishes)
    page.evaluate("sessionStorage.removeItem('twiggy')")
    open_chat()
    expect(choice).to_have_value("en-IN")
    expect(page.get_by_text(original, exact=True)).to_have_count(0)
    page.close()
    print("PASS Hindi selection, native budget and exclusions, English follow-up and new-session isolation",
          "with server restart" if restart else "with reload")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            exercise(browser)
        finally:
            browser.close()
