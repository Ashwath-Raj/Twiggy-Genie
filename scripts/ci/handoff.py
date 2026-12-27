"""Write a revision-bound handoff after the exact package has been exercised."""
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess
import sys

folder = Path(sys.argv[1])
repo = 'https://github.com/' + os.environ['GITHUB_REPOSITORY']
revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
run_url = repo + '/actions/runs/' + os.environ['GITHUB_RUN_ID']
assert revision == os.environ['BUILD_SHA']
source = repo + '/blob/' + revision + '/'
load = lambda name: json.loads((folder / name).read_text())
official = load('official.json')
independent = load('receipt-check.json')
assert official['build'] == revision
metrics = official['metrics']
assert independent['passed'] == metrics['passed'] and independent['cases'] == metrics['n']
assert independent['approvedCheckouts'] == metrics['confirmed']
security = load('release-security.json')
retrieval = load('product-ranking.json')['retrieval']
cohorts = load('recommendation-cohorts.json')
build = (folder / 'container-build.log').read_text()
passed = re.search(r'ℹ pass (\d+)', build)[1]
assert 'ℹ fail 0' in build and 'ℹ tests ' + passed in build
for phase in ('seed', 'restart', 'replacement', 'restore'):
    assert 'verified phase ' + phase in (folder / 'release-smoke.log').read_text()
assert 'PASS all 21 tools and persisted receipt isolation' in (folder / 'inspector.log').read_text()

def permalink(text, base_dir=''):
    def resolve(match):
        target = match[1]
        if '#' in target:
            path_part, anchor = target.split('#', 1)
            anchor = '#' + anchor
        else:
            path_part, anchor = target, ''
        normalized = posixpath.normpath(posixpath.join(base_dir, path_part)) if base_dir else path_part
        return '](' + source + normalized + anchor + ')'
    return re.sub(r'\]\((?!https?://|#)([^)]+)\)', resolve, text)

table = subprocess.check_output([sys.executable, 'scripts/check_specification.py'], text=True)
ledger = Path('docs/quality/SPECIFICATION_LEDGER.md').read_text()
header = f'**Evidence revision** `{revision}` · [Exact workflow]({run_url})\n\n'
(folder / 'EXACT_SPECIFICATION_LEDGER.md').write_text(header + permalink(ledger, 'docs/quality'))
guide = permalink(Path('docs/quality/ENGINEERING_HANDOFF.md').read_text(), 'docs/quality')
report = f"""# Exact-candidate qualification

{header}**Full-product acceptance remains incomplete.** The classification table comes from the tracked source ledger. Package checks establish the measured workflows below. The ledger records the acceptance scope of each individual requirement.

| Check | Measured result | Artifact |
| --- | --- | --- |
| Source and integration | {passed} passed, zero failed inside Docker | [Build log](container-build.log) |
| Chromium and MCP | Desktop and narrow-width ordering, scoped keyboard/axe and 21 Inspector tools | [Browser](browser.log) · [Accessibility](local_coverage_browser.log) · [Operator](operator_packaged_browser.log) · [Inspector](inspector.log) |
| Official suite | {metrics['passed']}/{metrics['n']}, {metrics['violations']} violations, {metrics['duplicates']} duplicates, {metrics['confirmed']}/{metrics['attempted']} approved checkouts | [Cases](official.json) · [Independent SQLite receipt check](receipt-check.json) |
| Tool use and latency | {metrics['averageCalls']} calls per case, median {metrics['medianMs']} ms, p95 {metrics['p95Ms']} ms, USD {metrics['costUSD']} offline inference | [Official records](official.json) |
| Retrieval | NDCG@5 {retrieval['means']['ndcg']}, {retrieval['correctlyAbstained']}/{retrieval['negative']} unsupported queries correctly withheld | [Labels and results](product-ranking.json) |
| Recommendation cohorts | NDCG@5 {cohorts['summary']['metrics']['ndcg']} and {cohorts['extended']['summary']['metrics']['ndcg']} on synthetic cohorts | [Cohort results](recommendation-cohorts.json) |
| Exact image | `{security['imageId']}`, {security['releaseFindings']} HIGH/CRITICAL findings | [Scan gate](release-security.json) · [Full scan](container-vulnerabilities.json) |
| Local package | Fresh install, restart, container replacement, encrypted backup and restore checked | [Package checks](release-smoke.log) |
| Release preflight | [Configuration, coverage, failures and eligibility](preflight.json) | [Tarball SHA-256](release-SHA256SUMS) |

## Requirement counts

{table}
[Exact specification ledger](EXACT_SPECIFICATION_LEDGER.md) · [Repository status]({source}docs/quality/STATUS.md) · [Final workflow conclusion]({run_url})

"""
(folder / 'ANTIGRAVITY_EXACT_HANDOFF.md').write_text(report + guide)

# Match full test names or unique title prefixes, never file-level passes.
# A matching test run does not automatically qualify the requirement.
titles = re.findall(r'✔ (.+?) \([\d.]+ms\)', build)
rows = []
for line in ledger.splitlines():
    match = re.match(r'^\| \[?([0-9C]+-\d+)', line)
    if not match:
        continue
    original, implementation, evidence, status = [v.strip() for v in line.strip('|').split(' | ')]
    hint = evidence.partition(' · ')[2].partition(' — ')[0].strip()
    matches = [name for name in titles if hint and name.startswith(hint)]
    result = 'unmatched or requires separate evidence'
    artifact = None
    if len(matches) == 1:
        result, artifact = 'test passed', 'container-build.log'
    elif hint.startswith('PASS '):
        logs = [p.name for p in folder.glob('*.log') if hint in p.read_text(errors='replace')]
        if logs:
            result, artifact = 'browser marker observed', logs
    rows.append(dict(id=match[1], revision=revision, requirement=original, implementation=implementation,
                     references=evidence, tests=matches, result=result, artifact=artifact, assessment=status))
assert len(rows) == len({row['id'] for row in rows}) == 619
(folder / 'requirement-evidence.json').write_text(json.dumps(rows, indent=2, ensure_ascii=False))
