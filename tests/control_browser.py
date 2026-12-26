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
            rejected=page.request.post(page.url.rstrip('/')+'/api/cart/items',headers={'Authorization':'Bearer '+account['token']},data={'dish_id':'D0002'})
            assert rejected.status==409, rejected.status
            request_id=rejected.headers['x-request-id']
            page.get_by_role('button',name='Workspace tools').click()
            page.get_by_role('button',name='Agent monitor and experiments').click()
            expect(page.get_by_label('Inspect workflow')).to_be_visible()
            page.get_by_text('Recent service requests',exact=True).click()
            row=page.get_by_role('row').filter(has_text=request_id)
            expect(row).to_contain_text('HTTP 409')
            row.get_by_text('Inspect request',exact=True).press('Enter')
            expect(row).to_contain_text('Request rejected')
            expect(row).to_contain_text('blocked')
            assert account['token'] not in row.inner_text()
            print('PASS keyboard investigation correlates rejected cart request ID, policy block and HTTP 409')
            page.get_by_role('button',name='Policy decisions').click()
            page.get_by_role('button',name='Model registry').click()
            expect(page.get_by_text('Catalogue names and aliases',exact=False).first).to_be_visible()
            page.get_by_role('button',name='Experiments',exact=True).click()
            page.get_by_role('button',name='Run comparison').click()
            summary=page.get_by_role('button', name=re.compile(r'catalogue .* → classic'))
            summary.first.click(timeout=45000)
            with page.expect_download() as event:
                page.get_by_role('button',name='Export comparison').click()
            report=json.loads(Path(event.value.path()).read_text())
            assert report['baseline']['calls']==report['candidate']['calls']==13
            assert all(a['violations']==0 and a['cost']==0 for a in [report['baseline'],report['candidate']])
            assert [suite['id'] for suite in report['manifest']] == ['discovery', 'constraints', 'planning']
            assert not report['eligible'], 'Multi-axis runs cannot promote a profile.'
            print(json.dumps({'suite':report['suite'], 'baseline':report['baseline']['passed'],
                              'candidate':report['candidate']['passed'], 'casesPerArm':len(report['candidate']['samples']),
                              'callsPerArm':13, 'violations':0,'costUsd':0,'download':'verified'}))
            browser.close()
    finally:
        process.terminate()
        process.wait(timeout=10)
