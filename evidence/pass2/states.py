"""Use with continuity.py in a private application process."""
import re
import sqlite3
from playwright.sync_api import expect


def check_states(browser,restart,db,home,ask,get,button):
    user=browser.new_page()
    home(user)
    ask(user,"Add a masala dosa")
    assert get(user,"chat")[1][-1]["reply"]["kind"]=="preview"
    status=user.evaluate("""async()=> (await fetch('/api/profile',{method:'PUT',headers:{authorization:'Bearer '+sessionStorage.getItem('twiggy'),'content-type':'application/json'},body:JSON.stringify({city:'Bengaluru',budget:400,diet:'veg',allergens:['peanut']})})).status""")
    assert status==200,status
    restart()
    home(user)
    button(user,"Chat").click()
    ask(user,"Preview my order")
    reply=get(user,"chat")[1][-1]["reply"]
    assert reply["kind"]=="preview",reply["kind"]
    assert reply["cart"]["limits"]["budget"]==400
    assert reply["cart"]["limits"]["allergens"]==["peanut"]
    assert reply["cart"]["limits"]["diet"]=="veg"
    expect(user.get_by_role("button",name=re.compile("^Confirm order"))).to_be_visible()
    assert not get(user,"orders")[1]
    print("PASS 5-273 profile revision and restart preserve cart context, preview uses updated diet, allergen and budget without clarification")
    user.close()
    p=browser.new_page()
    home(p)
    ask(p,"Find masala dosa")
    expect(p.locator(".answer .dish").first).to_be_visible()
    expect(p.locator(".tracker")).to_have_count(0)
    ask(p,"Add the first one")
    review=p.get_by_role("button",name=re.compile("^Confirm order"))
    expect(review).to_be_visible()
    summary="Simulated payment. No money is collected."
    expect(p.locator(".answer .receipt").last).to_contain_text(summary)
    button(p,"Cart 1").click()
    basket=p.locator("dialog .receipt")
    expect(basket).to_contain_text(summary)
    initial=get(p,"cart")[1]
    for action,q in [("Increase",2),("Decrease",1)]:
        with p.expect_response(lambda r:r.url.endswith("/cart/items")) as response:
            basket.get_by_role("button",name=re.compile("^"+action)).click()
        assert response.value.ok
        expect(basket).to_contain_text(str(q)+" × ₹")
        assert get(p,"cart")[1]["total"]==initial["total"]*q
    button(p,"Close").click()
    assert get(p,"cart")[1]["items"]==initial["items"]
    expect(review).to_have_count(0)
    print("PASS 5-276 reversible cart edits show both quantities and totals and invalidate the old approval")
    ask(p,"Preview my order")
    expect(review).to_be_visible()
    pending=[]
    def pause(route):
        pending.append(route)
    p.route("**/api/chat",pause,times=1)
    review.click()
    expect(p.get_by_text("Genie is checking…",exact=True)).to_be_visible()
    expect(p.locator(".tracker")).to_have_count(0)
    expect(review).to_have_count(0)
    with sqlite3.connect(db) as conn:
        assert conn.execute("select count(*) from orders").fetchone()[0]==0
    assert len(pending)==1
    pending[0].continue_()
    expect(p.locator(".tracker").last).to_contain_text("placed")
    assert len(get(p,"orders")[1])==1
    button(p,"Orders").click()
    expect(p.locator("dialog .receipt")).to_contain_text(summary)
    print("PASS 2-030 pending request held at browser transport, no tracker or receipt until release, simulated payment in preview, cart and history")
    p.close()
    b=browser.new_page()
    home(b)
    ask(b,"Add a masala dosa")
    expect(b.get_by_role("button",name=re.compile("^Confirm order"))).to_be_visible()
    ask(b,"Remove the diet restriction")
    reply=get(b,"chat")[1][-1]["reply"]
    assert reply["kind"]=="clarify"
    restart()
    home(b)
    button(b,"Chat").click()
    expect(b.locator(".answer").last).to_contain_text(reply["text"])
    ask(b,"Confirm order")
    assert get(b,"orders")[1]==[]
    assert get(b,"cart")[1]["items"]
    print("PASS restored clarification and prevented stale consent after restart")
