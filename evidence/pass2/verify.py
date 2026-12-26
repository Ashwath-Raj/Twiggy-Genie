"""Validate this evidence folder with optional downloaded GitHub Actions artifacts."""
from pathlib import Path
from collections import Counter
import json
import re
import sys

p=Path(__file__).resolve().parent
def read(filename):
    return (p/filename).read_text()
def lines(path):
    rows=[json.loads(line) for line in path.read_text().splitlines()]
    assert len(rows)==216
    return {(x["i"],x["point"]):x for x in rows}

mapping=json.loads(read("crosswalk.json"))
revision=mapping["revision"]
ledger=(p.parent.parent/"docs/quality/SPECIFICATION_LEDGER.md").read_text()
ids=re.findall(r"^\| \[?([\dC]+-\d+)",ledger,re.M)
assert len(ids)==619 and set(ids)==mapping["rows"].keys()
assert Counter(row["decision"].split(".")[0] for row in mapping["rows"].values())==mapping["counts"]
for key,row in mapping["rows"].items():
    assert row["requirement"] in ledger and row["observation"],key
    for name,n in re.findall(r"pass2/([\w.-]+\.txt)#L(\d+)",row["test"]):
        assert row["test"].split(" · ")[1].split(" — ")[0] in read(name).splitlines()[int(n)-1],key
assert "ℹ pass 182" in read("full.txt") and "ℹ fail 0" in read("full.txt")
assert "42 passed" in read("acceptance.txt")
assert read("reconciliation.txt").count("PASS reconciliation")==40
assert revision in read("reconciliation.txt")
assert read("publication.txt").count("PASS ")==4
tools=set(re.findall(r"PASS negative (\w+) auth unknown",read("inspector.txt")))
assert len(tools)==21
assert tools==set(re.findall(r"PASS SDK rejected malformed service output (\w+)",read("tools.txt")))
assert tools==set(re.findall(r"PASS (\w+) input/output schema",read("tools.txt")))
rows=lines(p/"effects.jsonl")
expected={(i,pt) for i in range(66) for pt in ["before-receipt","before-committed","after-committed"]+
          (["before-reserved","after-reserved","before-job-result"] if i<6 else [])}
assert rows.keys()==expected and len({r["route"] for r in rows.values()})==66
for (i,point),r in rows.items():
    assert r["build"]==revision and all(r[x] for x in ["prior","effect","stable","raceValid","injected","passed"])
    assert len(r["race"])==len(r["stages"])==2
    assert all(s["pass"] and s["unauthorized"]==s["revoked"]==401 and s["unrelatedUnchanged"] for s in r["stages"])
    if i>=57:
        assert r["route"] in tools and all(s["resultMatchesOwner"] for s in r["race"])
print("PASS retained evidence",revision,mapping["counts"],Counter(x["expected"] for x in rows.values()))
if len(sys.argv)>1:
    folder=Path(sys.argv[1])
    ci=lines(folder/"crash-recovery-evidence/crash-matrix.jsonl")
    assert rows.keys()==ci.keys()
    for k,x in rows.items():
        assert ci[k]["pass"] and ci[k]["signal"]=="SIGKILL"
        assert all(ci[k][a]==x[a] for a in ["route","build","expected"])
    verify=folder/"verification-evidence"
    report=json.loads((verify/"official.json").read_text())
    assert report["build"]==revision and report["metrics"]["passed"]==34
    indexed=json.loads((verify/"requirement-evidence.json").read_text())
    assert len(indexed)==619 and all(x["revision"]==revision and x["requirement"]==mapping["rows"][x["id"]]["requirement"] for x in indexed)
    print("PASS CI operation/boundary pairs, requirement identities and official build")
