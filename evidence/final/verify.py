"""Verify local evidence, and optionally cross-check an extracted CI verification + recovery pair."""
from collections import Counter
from pathlib import Path
import json, re, sys

p = Path(__file__).resolve().parent
read = lambda f: (p/f).read_text()
load = lambda f: json.loads(read(f))
rows = [json.loads(line) for line in read("effects.jsonl").splitlines()]
by_key = {(r["i"],r["point"]):r for r in rows}
assert len(rows) == len(by_key) == 216
assert Counter(r["expected"] for r in rows) == dict(absent=132, committed=66,reserved=18)
assert len({r["route"] for r in rows}) == 66
assert sum(s["roleDenied"] == 403 for r in rows for s in r["stages"]) == 162
for row in rows:
    assert all(row[field] for field in ["passed","effect","prior","stable","injected","raceValid"])
    assert len(row["stages"]) == 2
    for s in row["stages"]:
        assert s["pass"] and not s["delta"] and s["unrelatedUnchanged"]
        assert s["expired"] == s["revoked"] == s["unauthorized"] == 401
        assert s["roleDenied"] in (None,403)
assert read("publication.txt").count("PASS ") == 4
assert "ℹ pass 189" in read("full.txt") and "ℹ fail 0" in read("full.txt")
assert "42 passed" in read("pytest.txt")
assert read("reconciliation.txt").count("PASS reconciliation") == 40
report = load("preflight.json")
assert report["eligible"] and report["failed"] == [5,6,15,20,29,34]
assert report["revision"] in read("reconciliation.txt") and report["run"] in read("correlation.txt")
names = set(re.findall(r"PASS negative (\w+) auth unknown", read("inspector.txt")))
assert len(names) == 21
assert names == set(re.findall(r"PASS SDK rejected malformed service output (\w+)", read("tools.txt")))
assert names == set(re.findall(r"PASS (\w+) input/output schema", read("tools.txt")))
ledger = (p.parents[1]/"docs/quality/SPECIFICATION_LEDGER.md").read_text()
decisions = load("decisions.json")
assert set(decisions) == set(re.findall(r"^\| \[([\dC]+-\d+)\]",(p.parent/"pass2/OPEN.md").read_text(),re.M))
for key, row in decisions.items():
    assert row["criterion"] in ledger
    if key in ("0-003", "14-729"):
        updated = next(x for x in ledger.splitlines() if x.startswith("| [" + key + "]"))
        assert "COMPLETE — VERIFIED." in updated and "../../evidence/closure/" in updated
    else:
        assert row["status"] + ". " + row["finding"] in ledger
    for f in row["evidence"]:
        assert (p/f).is_file() and (p/f).stat().st_size
print("PASS 33 decisions, 216 crash boundaries, 4 publication boundaries, 21 MCP tools, 40 official cases")
if len(sys.argv) == 3:
    root = Path(sys.argv[1])
    rev = sys.argv[2]
    ci = [json.loads(l) for l in (root/"crash-recovery-evidence/crash-matrix.jsonl").read_text().splitlines()]
    assert len(ci) == len(by_key) and {(r["i"],r["point"]) for r in ci} == by_key.keys()
    for r in ci:
        local = by_key[r["i"],r["point"]]
        assert r["pass"] and r["signal"] == "SIGKILL" and r["build"] == rev
        assert all(local[k] == r[k] for k in ["route","expected"])
        for k in ["observed","resumed"]:
            assert r[k]["expired"] == r[k]["revoked"] == 401
            assert r[k]["roleDenied"] == local["stages"][0]["roleDenied"]
    folder = root/"verification-evidence"
    package = json.loads((folder/"preflight.json").read_text())
    assert package["revision"] == rev and package["eligible"] and package["failed"] == report["failed"]
    assert len(json.loads((folder/"requirement-evidence.json").read_text())) == 619
    print("PASS CI",rev,"matched recovery operation set and packaged evaluation")
