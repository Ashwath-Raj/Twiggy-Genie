"""Read-only independent comparison of an official export, SQLite records and the catalogue.
Run from the checkout, passing the isolated DB and matching var/<id>.json paths.
"""
import json
import sqlite3
import sys
from pathlib import Path

db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+"?mode=ro", uri=True)
report = json.loads(Path(sys.argv[2]).read_text())
catalogue = Path("data/twiggy_genie_v1")
dishes = {d["id"]:d for d in json.loads((catalogue/"dishes.json").read_text())}
stores = {r["id"]:r for r in json.loads((catalogue/"restaurants.json").read_text())}
inputs = json.loads((catalogue/"intents.json").read_text())
assert len(report["records"]) == len(inputs) == 40
print("Revision", report["build"])
assert db.execute("SELECT build,started FROM runs WHERE id=?", (report["id"],)).fetchone()==(report["build"],report["started"])
events = extractions = tools = candidates = empty = 0
failed = []
for i, (r, source) in enumerate(zip(report["records"], inputs),1):
    row = db.execute("SELECT record,passed,failure FROM cases WHERE run=? AND id=?",(report["id"],i)).fetchone()
    assert json.loads(row[0]) == r and row[1] == r["passed"] and row[2] == r["failure"], i
    assert r["input"] == source["text"] and r["expected"] == source["expect"]
    assert r["latency"] >= 0
    assert r["tokens"] == sum(t["usage"]["tokens"] for t in r["turns"]) == 0
    assert r["costUSD"] == sum(t["usage"]["estimatedCostUsd"] for t in r["turns"]) == 0
    if not r["passed"]:
        assert r["failure"] and not r["receipts"]["after"]
        failed.append(i)
    for x in r["extraction"]:
        t = r["turns"][0]
        value = t["plan"]["filters"]["maxEta"] if x["field"]=="eta" else t["explicit"][x["field"]]
        assert x["matched"] and value==x["expected"]==x["actual"],i
        extractions += 1
    for t in r["turns"]:
        assert [s["seq"] for s in t["operations"]] == list(range(1,len(t["operations"])+1))
        for kind,field in (("policy_decision","policyDecisions"),("tool_outcome","toolOutcomes")):
            for event in t[field]:
                actual = db.execute("SELECT workflow_id,event_kind,decision,operation,rule FROM control_policy_events WHERE id=?", (event["id"],)).fetchone()
                assert actual == (t["workflowId"],kind,event["decision"],event["operation"],event["rule"]),i
                events += 1
    inspection = r["inspection"]
    assert len(r["trace"]) == len(inspection["mcp"]),i
    for entry, trace in zip(inspection["mcp"],r["trace"]):
        for k in ("tool","ok","ms","args","result","workflowId","code"):
            assert entry.get(k)==trace.get(k),(i,k)
        tools += 1
    for hit in inspection["retrieval"]["events"]:
        assert hit["caseId"]==i and hit["workflowId"]==r["turns"][hit["turn"]-1]["workflowId"]
        if hit["count"] == 0:
            assert not hit["candidates"]
            empty += 1
        for rank, c in enumerate(hit["candidates"],1):
            item = dishes[c["id"]]
            assert c["rank"]==rank and c["name"]==item["name"] and c["restaurantId"]==item["restaurant_id"]
            assert c["price"]==item["price"] and c["allergens"]==item["allergens"]
            candidates += 1
    recorded = inspection["transactions"]["orderReceipts"]
    placed = db.execute("SELECT id,status,receipt FROM orders WHERE uid=?", (i,)).fetchall()
    assert len(recorded)==len(placed)==int(r["confirmed"])
    for receipt,(oid,state,raw) in zip(recorded,placed):
        assert receipt == {"orderId":oid,"status":state,"total":json.loads(raw)["total"]}
    print(i,"PASS reconciliation",len(r["trace"]),"tools",len(placed),"receipts",r["failure"] or "fulfilled")
assert extractions==39 and empty>0 and candidates>0 and events>0
assert failed == [5,6,15,20,29,34]
assert min(x["price"] for x in dishes.values() if stores[x["restaurant_id"]]["city"]=="Pune")*10 > 400
assert not any(r["name"].lower()=="spice house 7" for r in stores.values())
for city in ("Delhi","Pune"):
    assert not any("chicken biryani" in x["name"].lower() and stores[x["restaurant_id"]]["city"]==city for x in dishes.values())
for city in ("Mumbai","Hyderabad"):
    assert not any(x["name"].startswith(("Chocolate Brownie","Fruit Custard","Gulab Jamun","Peanut Chikki","Rasmalai")) and stores[x["restaurant_id"]]["city"]==city for x in dishes.values())
print("PASS 9-493 9-496 9-519 9-520", extractions,"labels",tools,"tool results",events,"policy and tool events", candidates,"candidates",empty,"empty retrievals",len(failed),"failures retained")
