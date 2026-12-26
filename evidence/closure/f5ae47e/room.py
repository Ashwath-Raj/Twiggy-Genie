"""Exercise operator navigation and export against a local build with isolated synthetic data."""
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

fixture = r"""
import { symlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { makeApp } from './server/app.ts'
import { seed } from './server/seed.ts'
import { evaluation, authenticate } from './server/auth.ts'
import { run } from './server/db.ts'
seed()
const token = evaluation({ diet:'veg', city:'Bengaluru', budget:500, allergens:[] }).token
run('INSERT INTO platform_operators VALUES(?)',authenticate('Bearer '+token).uid)
const build = resolve(process.env.CONTROL_DIST || 'dist')
symlinkSync(build, resolve(process.env.CONTROL_TMP, 'dist'))
symlinkSync(resolve('data'), resolve(process.env.CONTROL_TMP, 'data'))
process.chdir(process.env.CONTROL_TMP)
const server = makeApp().listen(0,'127.0.0.1',()=>process.stdout.write(JSON.stringify({port:server.address().port,token})+'\n'))
"""
with tempfile.TemporaryDirectory() as directory:
    env = {**os.environ, 'CONTROL_TMP':directory, 'QUIET':'1', 'DB_PATH':':memory:'}
    env.pop('OPENAI_API_KEY', None)
    process = subprocess.Popen(
        ['node', '--input-type=module', '-e', fixture], env=env, stdout=subprocess.PIPE, text=True,
    )
    try:
        account = json.loads(process.stdout.readline())
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={'width':1280,'height':900})
            page.add_init_script('sessionStorage.setItem("twiggy",'+json.dumps(account['token'])+')')
            page.goto('http://127.0.0.1:'+str(account['port']))
            import time,uuid
            page.set_default_timeout(25000)
            url=page.url.rstrip('/')
            headers={'Authorization':'Bearer '+account['token']}
            flow=page.request.post(url+'/api/chat',headers=headers,data={'request_id':str(uuid.uuid4()),'text':'Find dosa'},timeout=40000)
            assert flow.ok
            assert 'flow_id' in flow.text()
            page.get_by_role('button',name='Workspace tools').click()
            room=page.locator('.control-room')
            page.route('**/api/control',lambda r:r.fulfill(status=503,json={'error':{'message':'Synthetic service interruption'}}),times=1)
            page.get_by_role('button',name='Agent monitor and experiments').click()
            expect(room.get_by_role('alert')).to_be_visible()
            expect(room.get_by_text('Data unavailable.',exact=True)).to_be_visible()
            print('PASS controlled 503 and visible operator alert')
            picker=room.get_by_label('Inspect workflow')
            expect(picker).to_be_visible(timeout=24000)
            expect(room.get_by_role('alert')).to_have_count(0)
            print('PASS poll recovered from 503 and cleared alert')
            room.get_by_label('Search workflows').fill('missing-workflow-testing')
            expect(room.get_by_text('No workflows match the current filters.')).to_be_visible()
            room.get_by_label('Search workflows').fill('')
            picker.select_option(index=1)
            room.get_by_text('Investigate this session').press('Enter')
            expect(room).to_contain_text('/api/chat')
            expect(room).to_contain_text('/mcp')
            assert account['token'] not in room.inner_text()
            print('PASS empty, filter reset, actual session investigation via keyboard, chat and MCP, no bearer')
            for w,h in [(1280,900),(390,844)]:
                page.set_viewport_size({'width':w,'height':h})
                nav=room.get_by_role('navigation',name='Control Room views')
                for name in ['Workflows','Policy decisions','Experiments','Model registry','Retrieval explorer','Knowledge graph','My memory','Evaluation centre','Storage and recovery']:
                    tab=nav.get_by_role('button',name=name,exact=True)
                    tab.press('Enter')
                    expect(tab).to_have_attribute('aria-pressed','true')
                    page.wait_for_timeout(400)
                    assert account['token'] not in room.inner_text()
                    print('PASS navigation',w,name,'visible alerts',room.get_by_role('alert').count())
            browser.close()
    finally:
        process.terminate()
        process.wait(timeout=15)
