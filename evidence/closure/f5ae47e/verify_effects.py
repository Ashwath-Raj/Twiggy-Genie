"""Independent join of SIGKILL snapshots, restart probes, first commits and CI evidence."""
import json
from collections import Counter
from pathlib import Path
p=Path(__file__).resolve().parent
rev='f5ae47e40963f56329eaca4cf83d0e9918fff4bc'
def rows(name):
    return [json.loads(l) for l in (p/name).read_text().splitlines()]
effects=rows('effects.jsonl')
first=rows('first.jsonl')
checks={(r['i'],r['point']):r for r in effects}
assert len(checks)==len(effects)==216
assert Counter(r['expected'] for r in effects)==dict(absent=132,reserved=18,committed=66)
assert len(first)==66 and {r['i'] for r in first}==set(range(66))
ci=p/'ci/crash-recovery-evidence/crash-matrix.jsonl'
if ci.exists():
    other=rows(ci)
    assert {(r['i'],r['point']) for r in other}==checks.keys() and len(other)==216
    for r in other:
        local=checks[r['i'],r['point']]
        assert r['build']==rev and r['pass'] and r['signal']=='SIGKILL'
        assert all(r[f]==local[f] for f in ('expected','route'))
    print('PASS 216 matching CI process boundaries on',rev)
for r in effects:
    assert r['build']==rev and all(r[f] for f in ('stable','prior','passed','effect','injected','raceValid'))
    assert len(r['stages'])==2 and len(r['audits'])==4
    assert r['audits'][0]['receipt']==r['expected']
    assert all(x['ownerChecked'] for x in r['audits'])
    assert r['audits'][1:]==[r['audits'][1]]*3
    for s in r['stages']:
        assert s['pass'] and s['unrelatedUnchanged'] and not s['delta']
        assert s['expired']==s['revoked']==s['unauthorized']==401
        assert s['roleDenied'] in [None,403]
print('PASS',len(effects),'boundaries',sum(s['roleDenied']==403 for r in effects for s in r['stages']),'role denials',sum(len(r['audits']) for r in effects),'owner-scoped ledger observations')
lines=['# Recovery and first-commit matrix','',rev,'',
'The 66 independent first commits are separate executions. The 216 fault cases use two competing processes, then a retry and restart. Each snapshot checks the owner and keyed receipt, SQLite integrity and foreign keys. Counts are inserted and removed row images relative to the prior snapshot. An update counts in both columns. The change list covers the selected tables in the audit reader. A blank change list is not proof that the operation has no secondary effects.','',
'See [first.py](../first.py) for operation-specific assertions, [first commits](first.jsonl) and [all boundaries](effects.jsonl) for measurements. The first-run checks do not individually qualify every possible payload, asynchronous notification or job. C-05 remains open.','',
'| Operation | Primary store | Fault cases passed | Role denials | Selected first-commit changes (+/−) | Additional linked checks |','|---|---|---:|---:|---|---|']
for item in sorted(first,key=lambda x:x['i']):
    i=item['i']
    link=checks[i,'after-committed']
    assert item['build']==rev and item['first'] and item['ownership'] and item['route']==link['route']
    assert item['audit']==link['audits'][0],i
    sample=[r for r in effects if r['i']==i]
    assert len(sample)==(6 if i<6 else 3)
    fields=', '.join(f'{k} +{a}/−{b}' for k,(a,b) in item['audit']['changes'].items()) or 'None observed in selection'
    role=sum(s['roleDenied']==403 for r in sample for s in r['stages'])
    extra=item['linked'] if item['linked']!='standard' else 'See first.py'
    lines.append(f"| {item['route']} | {link['table']} | {len(sample)} | {role} | {fields} | {extra} |")
assert (p/'publication.txt').read_text().count('PASS ')==4
(p/'MATRIX.md').write_text('\n'.join(lines)+'\n')
print('PASS 66 fresh first commits and four publication boundaries')
