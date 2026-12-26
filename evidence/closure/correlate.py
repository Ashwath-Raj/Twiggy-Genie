"""Read-only correlation of isolated official Bench traces, policy and receipt provenance."""
import json
import sqlite3
import sys
from pathlib import Path

db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)
report = json.loads(Path(sys.argv[2]).read_text())
seen = set()
owners = set()
policies = searches = calls = facts = 0
for case in report["records"]:
    stored, = db.execute("SELECT record FROM cases WHERE run=? AND id=?", (report["id"], case["id"])).fetchone()
    assert json.loads(stored)["turns"] == case["turns"]
    for turn in case["turns"]:
        flow = turn["workflowId"]
        assert flow and flow not in seen
        seen.add(flow)
        assert db.execute("SELECT ended FROM control_flows WHERE id=?", (flow,)).fetchone()[0]
        routes = [r for r, in db.execute("SELECT route FROM request_traces WHERE workflow=?", (flow,))]
        assert routes.count("/api/chat") == 1
        calls += routes.count("/mcp")
        steps = db.execute("SELECT seq,stage,operation FROM control_steps WHERE flow=? ORDER BY seq", (flow,)).fetchall()
        # The turn is captured before the terminal dialogue persistence span.
        if steps[-1][1:] == ("database", "save-dialogue"):
            steps.pop()
        if steps[-1][1:] == ("result","commerce-outcome"):
            steps.pop()
        assert db.execute("SELECT count(*) FROM workflow_owners WHERE flow=?",(flow,)).fetchone()==(1,)
        assert steps == [(x["seq"], x["stage"], x["operation"]) for x in turn["operations"]]
        for event in turn["policyDecisions"] + turn["toolOutcomes"]:
            assert event["workflow_id"] == flow
            assert db.execute("SELECT workflow_id,decision,operation FROM control_policy_events WHERE id=?", (event["id"],)).fetchone() == (flow,event["decision"],event["operation"])
            policies += 1
    for event in case["inspection"]["retrieval"]["events"]:
        turn = case["turns"][event["turn"]-1]
        assert event["workflowId"] == turn["workflowId"] and event["caseId"] == case["id"]
        assert event["request"] == turn["request"]
        assert [x["id"] for x in event["candidates"][:8]] in [x["details"]["candidates"] for x in turn["operations"] if x["operation"] == event["tool"] and x["stage"] != "transport"]
        searches += 1
    for receipt in case["inspection"]["transactions"]["orderReceipts"]:
        order = receipt["orderId"]
        uid, body = db.execute("SELECT uid,receipt FROM orders WHERE id=?", (order,)).fetchone()
        assert receipt["total"] == json.loads(body)["total"] and uid not in owners
        owners.add(uid)
        links = [owner for owner,raw in db.execute("SELECT uid,body FROM memory_facts") if order in json.loads(raw)["orderIds"]]
        assert links and set(links) == {uid}
        facts += len(links)
assert len(seen) == db.execute("SELECT count(*) FROM control_flows").fetchone()[0]
assert searches and policies and calls and len(owners) == 5
print("PASS",report["id"],len(seen),"unique chat workflows,",calls,"MCP requests,",policies,"policy and outcome events,",searches,"retrieval events,",len(owners),"distinct receipt owners,",facts,"account-matched receipt memory links")
