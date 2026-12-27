"""Run from built checkout with Playwright Chromium. No external services or real accounts."""
import json
import os
import re
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright, expect

expect.set_options(timeout=25000)
port = int(os.environ.get("TEST_PORT", 3977))
base = f"http://127.0.0.1:{port}"
os.environ["BASE_URL"] = base
import sys
sys.path.insert(0, str(Path("tests").resolve()))
from language_browser import exercise


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def home(page):
    page.goto(base, wait_until="domcontentloaded")
    expect(page.locator(".dish").first).to_be_visible()


def ask(page, text):
    entry = page.get_by_label("Message Genie")
    entry.fill(text)
    with page.expect_response(lambda r: r.url.endswith("/api/chat") and r.request.method == "POST") as sent:
        entry.press("Enter")
    assert sent.value.status == 200
    sent.value.finished()
    expect(page.locator(".answer").last).to_be_visible()


def get(page, path):
    return page.evaluate("""async path=>{
      const res=await fetch('/api/'+path,{headers:{authorization:'Bearer '+sessionStorage.getItem('twiggy')}})
      return [res.status, await res.json()]
    }""", path)


def workflow(browser, restart, db):
    c=browser.new_page()
    home(c)
    ask(c,"Suggest a combo under ₹500")
    answer=get(c,"chat")[1][-1]["reply"]
    rendered=c.locator(".answer").last
    expect(rendered).to_contain_text("eligible combinations by dish rating, delivery time and price")
    prices=re.search(r"cost ₹(\d+) together.*For ₹(\d+) less, .* cost ₹(\d+) with a (\d+) minute estimate",answer["text"])
    assert prices,answer["text"]
    cost,saved,other,eta=map(int,prices.groups())
    assert cost==sum(item["price"] for item in answer["dishes"])<=500
    assert cost-other==saved>0 and eta>0
    assert not get(c,"cart")[1]["items"]
    print("PASS 5-228 compared combo prices, saving and ETA",cost,saved,other,eta)
    c.close()
    a, b = browser.new_page(), browser.new_page()
    home(a)
    home(b)
    ask(b, "Show me dosa")
    history = get(b, "chat")[1]
    assert len(history) == 1
    ask(a, "Add a masala dosa")
    confirm = a.get_by_role("button", name=re.compile("Confirm order"))
    expect(confirm).to_be_visible()
    a.locator(".answer .trace summary").last.click()
    log = a.locator(".answer .trace").last
    expect(log).to_contain_text(re.compile(r"✓ preview_order · \d+ ms · .+"))
    previous = get(a, "cart")[1]
    assert len(previous["items"]) == 1 and not get(a, "orders")[1]
    restart()
    home(a)
    button(a, "Chat").click()
    expect(a.locator(".bubble").first).to_contain_text("Add a masala dosa")
    assert get(a, "cart")[1]["items"] == previous["items"]
    button(a, "Clear conversation").click()
    expect(a.locator(".bubble")).to_have_count(0)
    assert get(a, "chat")[1] == []
    assert get(b, "chat")[1] == history
    assert get(a, "cart")[1]["items"] == previous["items"]
    with sqlite3.connect(db) as sql:
        assert sql.execute("SELECT count(*) FROM confirmations").fetchone()[0] == 0
    print("PASS 8-395 8-397 restored chat and cart after SIGKILL, cleared only owner's conversation and invalidated approval")
    ask(a, "Preview my order")
    expect(confirm).to_be_visible()
    assert not get(a, "orders")[1]
    with sqlite3.connect(db) as sql:
        sql.execute("UPDATE confirmations SET expires=0")
    confirm.click()
    expect(a.locator(".answer")).to_have_count(2)
    last = a.locator(".answer").last
    expect(last).to_contain_text("Request a fresh one")
    assert not get(a, "chat")[1][-1]["reply"]["trace"]
    assert not get(a, "orders")[1]
    print("PASS 5-262 expiry stops before tool execution, no receipt")
    ask(a, "Preview my order")
    expect(confirm).to_be_visible()
    with sqlite3.connect(db) as sql:
        sql.execute("UPDATE users SET version=version+1 WHERE id IN (SELECT uid FROM cart)")
    confirm.click()
    expect(a.locator(".answer")).to_have_count(4)
    last = a.locator(".answer").last
    last.locator(".trace summary").first.click()
    expect(last).to_contain_text(re.compile(r"! place_order · \d+ ms · .+"))
    expect(last).to_contain_text(re.compile("changed|expired|again|fresh|preview",re.I))
    assert not get(a, "orders")[1]
    expect(a.locator(".tracker")).to_have_count(0)
    print("PASS 2-028 5-269 5-279 16-778 tool summaries show successful preview and failed approval, no false receipt")
    ask(a, "Preview my order")
    expect(confirm).to_be_visible()
    confirm.click()
    expect(a.locator(".tracker").last).to_contain_text("placed")
    order, = get(a, "orders")[1]
    oid = order["order_id"]
    item = order["items"][0]
    assert item["id"] == previous["items"][0]["id"]
    with sqlite3.connect(db) as sql:
        sql.execute("INSERT INTO restaurant_operators SELECT max(id), ? FROM users", (item["restaurant_id"],))
    def kitchen(suffix,method,body):
        status=b.evaluate("""async ([path,method,body])=>{
          const res=await fetch('/api/operations/'+path,{method,
             headers:{authorization:'Bearer '+sessionStorage.getItem('twiggy'),'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
             body:JSON.stringify(body)})
          return res.status
        }""",[item["restaurant_id"]+suffix,method,body])
        assert status==200,status
    kitchen('/orders/'+oid+'/delay','PUT',{'preparation':12,'delivery':9})
    ask(a,'Track my order')
    follow=a.locator('.answer').last
    expect(follow).to_contain_text("12 minutes for preparation and 9 for delivery")
    expect(follow).to_contain_text(str(order['eta']+21)+" minutes from checkout")
    assert get(a,"orders")[1][0]["eta"]==order["eta"]
    print("PASS 5-233 5-234 mid-order delay visible in tracking and changed estimate with immutable receipt ETA")
    button(a, "Cancel order").click()
    button(a, "Confirm cancellation").click()
    expect(a.locator(".tracker").last).to_contain_text("cancelled")
    with sqlite3.connect(db) as sql:
        receipt, = sql.execute("SELECT receipt FROM orders WHERE id=?", (oid,)).fetchone()
    update = b.evaluate("""async item => {
        const r=await fetch('/api/operations/'+item.restaurant_id+'/menu/'+item.id,{
          method:'PATCH',headers:{authorization:'Bearer '+sessionStorage.getItem('twiggy'),'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
          body:JSON.stringify({price:item.price+17})})
        return r.status
    }""", item)
    assert update == 200, update
    restart()
    home(a)
    assert get(a, 'dishes/'+item['id'])[1]['price'] == item['price'] + 17
    saved, = get(a, "orders")[1]
    assert saved["items"] == order["items"] and saved["total"] == order["total"]
    assert saved["status"] == "CANCELLED"
    assert get(b, "orders/"+oid+"/events")[0] == 404
    events = get(a, "orders/"+oid+"/events")[1]["events"]
    assert [e["status"] for e in events] == ["PLACED", "CANCELLED"]
    assert events[1]["previous"] == "PLACED" and events[0]["recorded"] <= events[1]["recorded"]
    with sqlite3.connect(db) as sql:
        assert sql.execute("SELECT receipt FROM orders WHERE id=?", (oid,)).fetchone()[0] == receipt
    button(a, "Orders").click()
    expect(a.locator("dialog .receipt")).to_contain_text("₹"+str(item["price"]))
    button(a, "View order timeline").click()
    timeline = a.locator('[aria-label="Order timeline"]')
    expect(timeline).to_contain_text("placed")
    expect(timeline).to_contain_text("cancelled")
    print("PASS 3-120 3-127 6-338 17-798 immutable receipt after repricing, cancellation audit, restart, owner UI and foreign rejection")

    button(a, "Close").click()
    ask(a,"Find masala dosa")
    picks=get(a,"chat")[1][-1]["reply"]["dishes"]
    rid=picks[0]["restaurant_id"]
    with sqlite3.connect(db) as sql:
        sql.execute("INSERT OR IGNORE INTO restaurant_operators SELECT max(id), ? FROM users",(rid,))
    item["restaurant_id"]=rid
    kitchen('','PATCH',{'is_open':False})
    ask(a,"Add the first one")
    assert not get(a,"cart")[1]["items"]
    assert len(get(a,"orders")[1])==1
    ask(a,"Find masala dosa")
    choices=get(a,"chat")[1][-1]["reply"]["dishes"]
    assert choices and all(d["restaurant_id"]!=rid for d in choices)
    ask(a,"Add the first one")
    assert get(a,"cart")[1]["items"][0]["id"]==choices[0]["id"]
    expect(confirm).to_be_visible()
    assert len(get(a,"orders")[1])==1
    print("PASS 5-260 5-261 closure blocks stale ordinal, fresh search and approval-ready alternate from another kitchen, no purchase")

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        db = str(Path(tmp) / "test.sqlite")
        env = dict(os.environ, DB_PATH=db, QUIET="1", HOST="127.0.0.1", PORT=str(port), STEP_MS="300000")
        for key in ("OPENAI_API_KEY", "GENIE_SECONDARY_API_KEY"):
            env.pop(key, None)
        server = None

        def restart():
            global server
            if server:
                server.kill()
                assert server.wait() == -9
            server = subprocess.Popen(["node", "server/main.ts"], env=env)
            for _ in range(120):
                assert server.poll() is None
                try:
                    if urlopen(base + "/health", timeout=2).status == 200:
                        return
                except OSError:
                    time.sleep(.25)
            raise TimeoutError()

        try:
            restart()
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                exercise(browser, restart)
                if os.environ.get("CHECK_STATES"):
                    from states import check_states
                    check_states(browser,restart,db,home,ask,get,button)
                    browser.close()
                    sys.exit(0)
                workflow(browser, restart, db)
                browser.close()
        finally:
            if server and server.poll() is None:
                server.terminate()
                server.wait()
