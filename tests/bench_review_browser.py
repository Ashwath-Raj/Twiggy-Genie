"""Check private Bench review, explicit approval and source lineage on a running local build."""
import json
import os

from playwright.sync_api import expect, sync_playwright

base = os.environ["BASE_URL"]
assert base.startswith("http://127.0.0.1:")
token = os.environ["OPERATOR_TOKEN"]

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.add_init_script("sessionStorage.setItem('twiggy'," + json.dumps(token) + ")")
    page.goto(base)

    page.get_by_role("button", name="Workspace tools").click()
    page.get_by_role("button", name="Evaluation results").click()
    page.get_by_text("Configure evaluation suite", exact=True).click()
    page.get_by_label("Suite name").fill("Protocol review")
    page.get_by_label("Dataset source").select_option("modules")
    field = page.get_by_label("Module fixtures (JSON)")
    cases = json.loads(field.input_value())
    cases[0]["steps"][0]["expect"][0]["equals"] = False
    field.fill(json.dumps(cases[:1]))
    with page.expect_response(lambda r: r.url.endswith("/bench/suites/run"), timeout=90000) as running:
        page.get_by_role("button", name="Run evaluation suite").click()
    assert running.value.status == 201 and not running.value.json()["context"]["passed"]
    page.get_by_text("checkout-protocol · failed").click()
    expect(page.get_by_text("cancelled · Pass", exact=True)).to_be_visible()
    page.get_by_text("Review failure and run as a new regression").click()
    expected = page.get_by_label("Reviewed expectations (JSON)")
    value = json.loads(expected.input_value())
    value['assertions'][0][0]['equals'] = True
    expected.fill(json.dumps(value))
    page.get_by_label('Reason for review').fill('Cancellation persists after tracking.')
    page.get_by_label('I approve these expectations', exact=False).check()
    with page.expect_response(lambda r: r.url.endswith("/bench/suites/run"), timeout=90000) as rerun:
        page.get_by_role("button", name="Run reviewed regression").click()
    assert rerun.value.status == 201, rerun.value.status
    assert rerun.value.json()['context']['passed']
    assert rerun.value.json()['context']['review']['run'] == running.value.json()['id']
    print('PASS operator reviews a failed protocol case, reruns the corrected fixture and retains source lineage')
    browser.close()
