from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import json,os,sqlite3,re
E=Path(os.environ['E'])
base=os.environ['BASE_URL']
db=sqlite3.connect('file:'+os.environ['DB_PATH']+'?mode=ro',uri=True,isolation_level=None)
out=[]
def write(d):
 out.append(d)
 print(d['id'],d['status'],d.get('observed',''),flush=True)
 (E/'combined-edit-browser.json').write_text(json.dumps(out,indent=2,ensure_ascii=False)+'\n')
def fresh(w=1265,h=720,z=1):
 p=b.new_page(viewport={'width':w,'height':h},device_scale_factor=z)
 p.on('pageerror',lambda e:errors.append(str(e)[:150]))
 p.on('console',lambda m:errors.append(m.text[:125]) if m.type=='error' else None)
 p.set_default_timeout(9500)
 p.goto(base)
 expect(p.locator('.dish').first).to_be_visible()
 return p
def ask(p,text):
 n=p.locator('.answer').count()
 box=p.get_by_label('Message Genie')
 box.fill(text)
 box.press('Enter')
 expect(p.locator('.answer')).to_have_count(n+1)
 return p.locator('.answer').last.inner_text()
def geo(p,btn):
 p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
 return btn.evaluate("""b=>{let v=b.getBoundingClientRect(),c=b.closest('.messages'),m=c.getBoundingClientRect(),h=Math.max(0,Math.min(innerHeight,v.bottom,m.bottom)-Math.max(v.top,m.top,0));return {view:[innerWidth,innerHeight],visible:h,height:v.height,scrollWidth:document.documentElement.scrollWidth,hit:b.contains(document.elementFromPoint(v.left+v.width/2,v.top+v.height/2)),remaining:c.scrollHeight-c.scrollTop-c.clientHeight}}""")
def fully(g):return g['hit'] and g['visible']>=g['height']-0.5 and g['scrollWidth']<=g['view'][0]
def receipts(uid):
 orders=[]
 for (s,) in db.execute('select receipt from orders where uid=?',(uid,)):
  x=json.loads(s)
  orders.append(dict(total=x['total'],limits=x['limits'],items=[[i['id'],i['veg_type'],i['allergens']] for i in x['items']]))
 return orders
with sync_playwright() as pw:
 b=pw.chromium.launch()
 print('Chromium',b.version)
 for name,seq in [('SD04', ['Order chicken','Remove the chicken and make my order vegetarian','Preview order'])]:
  errors=[]
  p=fresh()
  uid=db.execute('select max(id) from users').fetchone()[0]
  history=[]
  for text in seq:
   history.append([text,ask(p,text)])
  p.screenshot(path=E/(name+'-preview.png'))
  if 'Confirm order' in history[-1][1]:
   p.locator('.answer .primary').last.click()
   expect(p.locator('.answer')).to_have_count(len(seq)+1)
  with p.expect_response(lambda r:r.url.endswith('/api/orders') and r.request.method=='GET') as req:
   p.get_by_role('button',name='Orders',exact=True).click()
  count=len(req.value.json())
  expect(p.get_by_role('dialog')).to_contain_text(re.compile('₹|No orders'))
  p.screenshot(path=E/(name+'-receipt.png'))
  rx=receipts(uid)
  assert count==len(rx)
  write(dict(id=name,steps=history,uid=uid,observed=rx,orders_api=count,console=errors,status='FAIL' if rx else 'PASS'))
  p.close()
 b.close()
