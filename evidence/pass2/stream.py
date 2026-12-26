"""Observe native Chromium audio playback and network timing without replacing audio or responses."""
import os
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    p=browser.new_page()
    p.add_init_script("""{
      const native=HTMLMediaElement.prototype.play
      window.played=[]
      HTMLMediaElement.prototype.play=function(...args){
        this.addEventListener('playing',()=>played.push(performance.now()),{once:true})
        return native.apply(this,args)
      }
    }""")
    p.goto(os.environ["BASE_URL"])
    expect(p.locator('.dish').first).to_be_visible()
    p.get_by_role("button",name="Chat",exact=True).click()
    p.get_by_label('Spoken input language').select_option("en-IN")
    p.get_by_label('Spoken replies').click()
    p.get_by_label('Message Genie').fill("How much did I spend this week then show my meal plans then find masala dosa then add the first one")
    with p.expect_response(lambda r:r.url.endswith('/api/chat') and r.request.method=='POST') as res:
        p.get_by_label('Send to Genie').click()
    assert res.value.ok
    res.value.finished()
    for _ in range(400):
        if p.evaluate('played.length')>=2: break
        p.wait_for_timeout(100)
    first,second,end=p.evaluate("""()=>[played[0],played[1],performance.getEntriesByType('resource').filter(r=>r.name.endsWith('/api/chat')).at(-1).responseEnd]""")
    print('Playback starts and end of chat response in ms',first,second,end)
    assert first<end and first<second
    assert not p.locator('.tracker').count()
    print("PASS 12-620 native playback began before chat finished, next segment played, no order")
    p.get_by_label('Spoken replies').click()
    result=p.evaluate("""async()=>{
      const r=await fetch('/api/voice/speak/stream',{method:'POST',headers:{authorization:'Bearer '+sessionStorage.getItem('twiggy'),'content-type':'application/json'},body:JSON.stringify({text:'Check the price. Review the cart. Confirm only when ready.',lang:'en-IN'}),signal:AbortSignal.timeout(10000)})
      return (await r.text()).trim().split('\\n').map(line=>{const e=JSON.parse(line);return [e.type,e.count??e.index,e.audioBase64?atob(e.audioBase64).slice(0,4):null]})
    }""")
    print(result)
    assert result[-1]==['done',len(result)-1,None] and len(result)>1
    assert all(r==['segment',i,'RIFF'] for i,r in enumerate(result[:-1]))
    print("PASS streamed WAV segment order and final count")
    browser.close()
