"""Regression assertions derived from the independent audit. Only run against a disposable loopback instance."""

from playwright.sync_api import sync_playwright, expect
from pathlib import Path
import json, os, re

base = os.environ["BASE_URL"]
assert base.startswith("http://127.0.0.1:")
E = Path(os.environ["E"])
out = {"cases": [], "axe": {}, "errors": [], "pageErrors": []}


def record(name, ok, result):
    out["cases"].append(
        {"name": name, "status": "PASS" if ok else "FAIL", "actual": result}
    )
    print(name, ok, str(result)[:180], flush=True)
    (E / "ui.json").write_text(json.dumps(out, indent=2, ensure_ascii=False))


def axe(p, name):
    p.evaluate(Path(os.environ["AXE"]).read_text())
    v = p.evaluate(
        """async()=>{let a=await axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]}});return a.violations.map(v=>({id:v.id,impact:v.impact,count:v.nodes.length,sample:v.nodes.slice(0,3).map(n=>({target:n.target,reason:n.failureSummary}))}))}"""
    )
    out["axe"][name] = v
    record("axe " + name, not v, [(i["id"], i["count"]) for i in v])


def ask(p, msg):
    n = p.locator(".answer").count()
    box = p.get_by_label("Message Genie")
    box.fill(msg)
    box.press("Enter")
    expect(p.locator(".answer")).to_have_count(n + 1, timeout=10000)
    return p.locator(".answer").last.locator("p").first.inner_text()


def start(b, w, h):
    p = b.new_page(viewport={"width": w, "height": h})
    p.set_default_timeout(6500)
    p.on("pageerror", lambda x: out["pageErrors"].append(str(x)))
    p.on(
        "console",
        lambda x: out["errors"].append(x.text[:180]) if x.type == "error" else None,
    )
    p.goto(base)
    expect(p.locator(".dish").first).to_be_visible()
    return p


with sync_playwright() as pw:
    b = pw.chromium.launch()
    out["browser"] = b.version
    for w, h in [
        (1265, 720),
        (1366, 768),
        (1920, 1080),
        (1440, 900),
        (390, 844),
        (320, 568),
        (768, 1024),
    ]:
        key = str(w) + "x" + str(h)
        p = start(b, w, h)
        if w in (1265, 390, 320):
            p.emulate_media(reduced_motion="reduce")
            p.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
            design = p.evaluate("""() => {
              const hero = document.querySelector('h1')
              const message = document.querySelector('.intro .composer')
              const cards = [...document.querySelectorAll('.dish .photo')]
              const motion = [...document.querySelectorAll('body *')].filter(element => {
                const css = getComputedStyle(element)
                return css.animationName !== 'none' || css.transitionDuration !== '0s'
              })
              return { headings: document.querySelectorAll('h1').length,
                       primary: parseFloat(getComputedStyle(hero).fontSize) > parseFloat(getComputedStyle(document.body).fontSize),
                       hierarchy: hero.getBoundingClientRect().bottom <= message.getBoundingClientRect().top,
                       cards: cards.length, missing: cards.filter(el => getComputedStyle(el).backgroundImage === 'none').length,
                       animated: motion.length }
            }""")
            record("Storefront hierarchy, imagery and reduced motion " + key,
                   design["headings"] == 1 and design["primary"] and design["hierarchy"] and
                   design["cards"] > 0 and not design["missing"] and not design["animated"], design)
            p.screenshot(path=E / ("home-" + key + ".png"))
            p.emulate_media(reduced_motion="no-preference")
        if w == 1265:
            imgs = p.evaluate(
                """async()=>{const photos=[...document.querySelectorAll('.photo')],urls=[...new Set(photos.map(x=>getComputedStyle(x).backgroundImage).filter(i=>i!='none').map(x=>x.split('"')[1]))];return {cards:photos.length,missing:document.querySelectorAll('.photo.missing').length,decoded:await Promise.all(urls.map(async url=>{let i=new Image();i.src=url;await i.decode();return [new URL(url).pathname,i.naturalWidth,i.naturalHeight]}))}}"""
            )
            record(
                "Food sprite decoding",
                len(imgs["decoded"]) > 0 and not imgs["missing"],
                imgs,
            )
            p.screenshot(path=E / "home.png")
            btn = p.locator(".dish .photoBtn").first
            btn.focus()
            p.keyboard.press("Enter")
            expect(p.get_by_role("dialog")).to_be_visible()
            focus = p.evaluate("!!document.activeElement.closest('dialog')")
            p.keyboard.press("Escape")
            expect(p.get_by_role("dialog")).to_have_count(0)
            p.evaluate(
                "()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))"
            )
            out["focusAfterEscape"] = p.evaluate(
                "document.activeElement.tagName + (document.activeElement.getAttribute('aria-label')||'')"
            )
            record(
                "Dialog keyboard focus and return",
                focus and btn.evaluate("e=>e===document.activeElement"),
                {
                    "focusInside": focus,
                    "restored": btn.evaluate("e=>e===document.activeElement"),
                },
            )
            axe(p, "home")
        widths = [p.evaluate("document.documentElement.scrollWidth")]
        reply = ask(p, "Find spicy vegetarian food below ₹300.")
        text = ask(p, "Add the first one")
        button = p.locator(".answer .primary").last
        expect(button).to_have_text(re.compile("Confirm order"))
        p.evaluate(
            "()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))"
        )
        geo = button.evaluate(
            """b=>{let v=b.getBoundingClientRect(),c=b.closest('.messages'),m=c.getBoundingClientRect(),h=Math.max(0,Math.min(innerHeight,v.bottom,m.bottom)-Math.max(v.top,m.top,0));return {visibleHeight:h,height:v.height,buttonTop:v.top,scrollRegionEnd:m.bottom,remainingScroll:c.scrollHeight-c.scrollTop-c.clientHeight,viewport:innerHeight}}"""
        )
        widths.append(p.evaluate("document.documentElement.scrollWidth"))
        record("No horizontal overflow " + key, max(widths) <= w, widths)
        record(
            "Full button before scroll " + key,
            geo["visibleHeight"] >= geo["height"] - 0.5,
            geo,
        )
        p.screenshot(path=E / ("preview-" + key + ".png"),animations="disabled")
        button.focus()
        p.keyboard.press("Tab")
        p.keyboard.press("Shift+Tab")
        record(
            "Keyboard focus " + key,
            button.evaluate(
                "e=>document.activeElement===e && e.matches(':focus-visible') && getComputedStyle(e).outlineStyle!=='none'"
            ),
            p.evaluate("document.activeElement.tagName"),
        )
        if w == 1265:
            record(
                "Conversational selection",
                "₹272" in text and "₹272" in reply,
                [reply, text],
            )
            axe(p, "preview")
            rev = p.locator("aside .primary").first
            expect(p.locator("aside .limits")).to_contain_text("Budget · ₹300")
            expect(rev).to_contain_text("272")
            record(
                "U08 eligible suggestions only",
                p.locator("aside .dish").count() == 0,
                p.locator("aside").inner_text()[:250],
            )
            inc = (
                p.locator("aside")
                .get_by_role("button", name=re.compile("Increase"))
                .first
            )
            record(
                "U09 sidebar increment disabled",
                inc.is_disabled()
                and "272" in rev.inner_text()
                and "300" in inc.get_attribute("title"),
                [inc.get_attribute("title"), rev.inner_text()],
            )
            t = ask(p, "Make it two")
            record("Chat quantity blocked", "300" in t and "272" in rev.inner_text(), t)
            ask(p, "Preview order")
            p.get_by_role("button", name=re.compile("^Confirm order")).press("Enter")
            expect(p.locator(".tracker").last).to_contain_text("placed")
            x = ask(p, "Track my order")
            p.get_by_role("button", name="Cancel order", exact=True).last.click()
            p.get_by_role("button", name="Confirm cancellation", exact=True).click()
            expect(p.locator(".tracker").last).to_contain_text("cancelled")
            p.reload()
            p.get_by_role("button", name="Orders", exact=True).click()
            expect(p.get_by_role("dialog")).to_contain_text("cancelled")
            record(
                "Explicit placement, tracking and cancellation after reload",
                "placed" in x,
                p.get_by_role("dialog").inner_text(),
            )
        if w == 390:
            p.get_by_role("button", name="Cart 1").click()
            expect(p.get_by_role("dialog")).to_contain_text("Budget · ₹300")
            p.keyboard.press("Escape")
            expect(p.get_by_role("dialog")).to_have_count(0)
            record("Mobile cart and Escape", True, "Budget and cart dialog closed")
        p.close()
    p = start(b, 1265, 720)
    ask(p, "Order a dosa")
    ask(p, "Keep the entire order under ₹200.")
    expect(p.locator("aside .limits [role=alert]")).to_contain_text("200")
    record(
        "D2 U10 quarantined over-budget cart",
        p.locator("aside .primary").is_disabled(),
        p.locator("aside .limits").inner_text(),
    )
    p.screenshot(path=E / "sidebar-blocked.png")
    p.reload()
    p.get_by_role("button", name="Cart 1").click()
    expect(p.get_by_role("dialog")).to_contain_text("₹200")
    record(
        "C6 budget on reload",
        p.get_by_role("dialog").locator(".primary").first.is_disabled(),
        p.get_by_role("dialog").locator(".limits").inner_text(),
    )
    p.close()
    p = start(b, 1440, 900)
    r = ask(p, "Compare South Indian restaurants")
    record(
        "Restaurant search",
        "Compare" in r and "min" in p.locator(".answer").last.inner_text(),
        p.locator(".answer").last.inner_text()[:360],
    )
    p.close()
    record(
        "Normal workflows JS/console",
        not out["errors"] and not out["pageErrors"],
        [out["errors"][:4], out["pageErrors"][:4]],
    )
    p = start(b, 1265, 720)

    def fault(route):
        out["duringRequest"] = p.get_by_label("Message Genie").is_disabled()
        out["liveText"] = p.locator(".messages [role=status]").inner_text()
        route.fulfill(status=503, json={"error": {"message": "Temporary test failure"}})

    p.route("**/api/chat", fault, times=1)
    box = p.get_by_label("Message Genie")
    box.fill("Find dosa")
    box.press("Enter")
    expect(p.get_by_text("Temporary test failure", exact=True)).to_be_visible()
    record(
        "Busy feedback", out["duringRequest"] and bool(out["liveText"]), out["liveText"]
    )
    retry = ask(p, "Find dosa")
    record(
        "503 feedback and manual retry",
        "dosa" in retry.lower(),
        {"retry": retry, "console": out["errors"][-1:]},
    )
    p.close()
    b.close()

assert all(r["status"] == "PASS" for r in out["cases"]), [
    r["name"] for r in out["cases"] if r["status"] == "FAIL"
]
