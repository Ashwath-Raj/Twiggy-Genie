from pathlib import Path
import json,sqlite3,os
from playwright.sync_api import sync_playwright,expect
d=sqlite3.connect('file:'+os.environ['DB_PATH']+'?mode=ro',uri=True,isolation_level=None)
out=[]
with sync_playwright() as pw:
 b=pw.chromium.launch()
 for populated in (False,True):
  p=b.new_page();p.goto('http://localhost:39852')
  expect(p.locator('.dish').first).to_be_visible()
  uid=d.execute('select max(id) from users').fetchone()[0]
  if populated:
   p.locator('.dish .add').first.click()
   expect(p.locator('header .cartBtn b')).to_have_text('1')
  items=lambda:d.execute('select did,qty from cart where uid=?',(uid,)).fetchall()
  before=items()
  for text,budget in [('Keep this order under ₹450',450),('Keep the entire order under ₹300',300)]:
   n=p.locator('.answer').count()
   box=p.get_by_label('Message Genie');box.fill(text);box.press('Enter')
   expect(p.locator('.answer')).to_have_count(n+1)
   cap=json.loads(d.execute('select body from order_policy where uid=?',(uid,)).fetchone()[0])['budget']
   receipts=d.execute('select count(*) from orders where uid=?',(uid,)).fetchone()[0]
   assert before==items() and cap==budget and receipts==0
   out.append(dict(populated=populated,text=text,before=before,after=items(),cap=cap,receipts=receipts))
  p.close()
 b.close()
Path(os.environ['E'],'browser-budget.json').write_text(json.dumps(out,indent=2))
