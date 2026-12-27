"""Set BENCH_COPY_SOURCE to the local synthetic official Bench DB, run from the built checkout."""
from continuity import home, button, ask, get, base, port, expect, sync_playwright
import json, os, sqlite3, subprocess, tempfile, time
from pathlib import Path
from urllib.request import urlopen

with tempfile.TemporaryDirectory() as tmp:
    target = Path(tmp)/"private.db"
    with sqlite3.connect(Path(os.environ["BENCH_COPY_SOURCE"]).resolve().as_uri()+"?mode=ro",uri=True) as src, sqlite3.connect(target) as db:
        src.backup(db)
    env = dict(os.environ, DB_PATH=str(target), PORT=str(port), HOST="127.0.0.1", QUIET="1",
               STEP_MS="300000", OPENAI_API_KEY="", GENIE_SECONDARY_API_KEY="")
    server = subprocess.Popen(["node","server/main.ts"],env=env)
    try:
        for _ in range(100):
            try:
                if urlopen(base+"/health").status==200:
                    break
            except OSError:
                time.sleep(.2)
        with sync_playwright() as pw:
            browser=pw.chromium.launch()
            expect.set_options(timeout=4500)
            page=browser.new_page()
            page.set_default_timeout(18000)
            home(page)
            ask(page, "Show me masala dosa")
            token=page.evaluate("sessionStorage.twiggy")
            def post(path, data):
                response=page.request.post(base+"/api/"+path, headers={"Authorization":"Bearer "+token},data=data)
                assert response.ok,(path,response.status)
                return response.json()
            with sqlite3.connect(target) as db:
                prior={json.loads(row[0])["items"][0]["restaurant_id"] for row in db.execute("select receipt from orders")}
            dish=next(d for d in post("restaurants/search",{"limit":20})["dishes"] if d["restaurant_id"] not in prior)
            post("cart/items",{"dish_id":dish["id"],"quantity":1})
            ticket=post("orders/preview",{})["confirmation_id"]
            receipt=post("orders",{"confirmation_id":ticket})
            denied=page.request.post(base+"/api/orders",headers={"Authorization":"Bearer "+token},data={"confirmation_id":ticket})
            assert denied.status in (400,409)
            assert get(page,"control")[0]==403
            post("memory",{"kind":"spice","value":"3"})
            with sqlite3.connect(target) as db:
                uid=db.execute("select uid from orders where id=?",(receipt["order_id"],)).fetchone()[0]
                db.execute("insert into platform_operators values(?)",(uid,))
                db.execute("insert into restaurant_operators values(?,?)",(uid,dish["restaurant_id"]))
            home(page)
            def click(name):
                button(page,name).press("Enter")
            click("Workspace tools")
            click("Manage restaurant operations")
            dialog=page.get_by_role("dialog")
            dialog.get_by_role("combobox",name="Restaurant",exact=True).select_option(dish["restaurant_id"])
            expect(dialog).to_contain_text(receipt["order_id"])
            expect(dialog).to_contain_text("1 orders · ₹"+str(receipt["total"])+" sales")
            expect(dialog).to_contain_text(dish["name"]+" · 1 units")
            print("PASS 15-746 15-747 16-775 operator queue, revenue and dish demand matched placed order")
            click("Close")
            click("Workspace tools")
            click("Agent monitor and experiments")
            click("Retrieval explorer")
            for collection, query, needle in [("restaurants","Bengaluru","Bengaluru"),("terms","paneer","paneer"),
                    ("preferences","spice","spice: 3"),("context","masala dosa","Show me masala dosa"),
                    ("evaluations","restaurant mismatch","restaurant mismatch"),("dishes","dosa no dairy under ₹450","dosa")]:
                dialog.get_by_role("combobox",name="Collection",exact=True).select_option(collection)
                page.get_by_label("Query",exact=True).fill(query)
                with page.expect_response(lambda r:r.url.endswith("/discovery/explore")) as response:
                    click("Inspect candidates")
                data=response.value.json()
                hit=next(x for x in data["hits"] if needle.lower() in x["text"].lower())
                row=dialog.get_by_role("listitem").filter(has_text=hit["text"]).first
                expect(row).to_contain_text("rerank "+format(hit["score"],".3f"))
                assert token not in dialog.inner_text()
                print("PASS retrieved",collection,len(data["hits"]),"matching result and rendered score")
            dialog.get_by_text("Ranking and policy counts").click()
            assert "dairy" in data["filters"]["allergens"] and data["filters"]["maxPrice"]==450
            expect(dialog).to_contain_text(str(data["diagnostics"]["rerankedFamilies"])+" reranked")
            click("My memory")
            expect(dialog).to_contain_text("Inferred from 1 order(s) · confidence 33%")
            expect(dialog).to_contain_text("Explicit preference")
            dialog.get_by_text("Source receipts",exact=True).first.click()
            expect(dialog).to_contain_text(receipt["order_id"])
            dialog.get_by_text("Revision history",exact=True).click()
            expect(dialog.locator("details").filter(has_text="Revision history").locator("p").first).to_be_visible()
            print("PASS memory confidence, explicit and inferred sources, revision list and receipt provenance")
            facts=dialog.locator("article").filter(has_text="Explicit preference").filter(has_text="spice")
            facts.get_by_role("button",name="Correct",exact=True).click()
            facts.get_by_label("Correct spice").fill("4")
            facts.get_by_role("button",name="Save correction").click()
            history=dialog.locator("details").filter(has_text="Revision history")
            expect(history).to_contain_text("user correction")
            expect(facts).to_contain_text("spice · 4")
            facts.get_by_role("button",name="Forget preference").click()
            expect(history).to_contain_text("preference deleted")
            expect(history).not_to_contain_text("3 → 4")
            expect(facts).to_have_count(0)
            print("PASS 13-701 user correction and deletion visible, removed value absent from history")
            click("Policy decisions")
            for op in ["preview_order","place_order"]:
                expect(dialog).to_contain_text(op)
            print("PASS policy inspection includes preview and placement")
            policy=dialog.inner_text()
            for label in ["review issued","confirmation consumed","blocked","authorization"]:
                assert label in policy,label
            assert ticket not in policy and token not in policy
            print("PASS 13-723 13-724 approved preview, consumed consent, rejected reuse and authorization event, no ticket displayed")
            click("Close")
            click("Workspace tools")
            click("Evaluation results")
            def download():
                with page.expect_download(timeout=30000) as event:
                    click("Export evaluation run")
                content=event.value.path().read_text()
                assert token not in content and ticket not in content
                return json.loads(content)
            expect(dialog).to_contain_text("no matching dish (4)")
            before=download()
            assert len(before["cases"])==40
            assert before["metrics"]["failures"]=={"restaurant mismatch":1,"budget and availability":1,"no matching dish":4}
            assert [r["id"] for r in before["cases"] if not r["passed"]]==[5,6,15,20,29,34]
            section=dialog.locator("[data-testid=bench-evidence-inspector]")
            section.get_by_label("Inspect case").select_option("1")
            expect(section).to_contain_text("Intent: select")
            expect(section).to_contain_text('Explicit constraints: {"diet":"veg","allergens":["peanut"],"budget":300,"unresolved":false}')
            print("PASS 9-508 selected intent and explicit diet, allergen, budget and resolution state")
            section.get_by_label("Inspect case").select_option("6")
            expect(section).to_contain_text("Intent:")
            print("PASS 13-708 13-709 original report three failure groups and six case IDs")
            card=dialog.locator("#bench-case-"+before["id"]+"-6")
            card.locator(":scope > summary").click()
            with page.expect_response(lambda r:r.url.endswith("/bench/replay"),timeout=90000) as response:
                card.get_by_role("button",name="Replay with isolated test account").click()
            assert response.value.status==200,response.value.status
            replay=response.value.json()["id"]
            expect(dialog.get_by_role("combobox",name="Evaluation run",exact=True)).to_have_value(replay)
            after=download()
            assert after["id"]==replay and len(after["cases"])==1
            case,=after["cases"]
            assert case["id"]==6 and case["failure"]=="restaurant mismatch" and not case["passed"]
            assert case["input"]==before["cases"][5]["input"]
            print("PASS replay export retained failed case ID, expected classification, input and new run ID")
            browser.close()
    finally:
        server.terminate()
        server.wait()
