"""Verify repeatable per-request effects separately from once-only resources.

Authentication middleware emits events for each failed probe. Trace recording
on response finish has no row for a killed request or for a denial before a
registered route is reached. The experiment itself issues 30 internal SDK
requests before storing the result. No clock value or SQL timing is copied.
"""

from collections import Counter
from hashlib import sha256
from pathlib import Path
import json
from uuid import UUID


def check(db, source, i, state, point, crashed, race, stages):
    def query(q, *args):
        c = db.execute(q, args)
        return [dict(zip([d[0] for d in c.description], r)) for r in c]

    def additions(table):
        assert not query(f"SELECT * FROM prior.{table} EXCEPT SELECT * FROM main.{table}"), (
            i,
            table,
            "rewritten history",
        )
        return query(f"SELECT * FROM main.{table} EXCEPT SELECT * FROM prior.{table}")

    req = json.loads(source.with_suffix(".json").read_text())
    events = additions("control_policy_events")
    traces = additions("request_traces")
    baseline = int(source.stat().st_mtime * 1000)
    version = sha256(
        b"\0".join(Path("server/" + p + ".ts").read_bytes() for p in ("policy", "declarations"))
    ).hexdigest()
    # Each stage invokes one fresh request, two concurrent requests and one
    # alternate-session request. Three credentials are tested before routing.
    expected = Counter()
    route = "/mcp" if i >= 57 else req["route"].split(" ", 1)[1]
    if i in (16, 17):
        route = "/api/simulation/runs | /api/simulation/runs/:id/replay"
    responses = list(race)
    for stage in stages:
        assert stage["unauthorized"] == stage["revoked"] == stage["expired"] == 401
        responses.extend(stage[k] for k in ("first", "second", "concurrent", "alternate"))
        if i in (0, 1, 21, 22, 55):
            assert stage["roleDenied"] == 403
            expected[(route, req["method"], 403)] += 1
    for result in responses:
        expected[(route, req["method"], result["status"])] += 1
    ran_experiment = i == 3 and (
        state == "committed" or (state == "reserved" and point != "after-reserved")
    )
    if ran_experiment:
        expected[("/mcp", "POST", 200)] += 28
        expected[("/mcp", "POST", 202)] += 2
    seen = Counter((r["route"], r["method"], r["status"]) for r in traces)
    assert seen == expected, (i, point, "trace", seen, expected)
    for r in traces:
        assert UUID(r["id"]).version == 4 and r["workflow"] is None
        assert all(r[k] >= 0 for k in ["duration", "reads", "writes", "transactions", "rollbacks"])
        assert baseline - 3000 <= r["created"] <= baseline + 180000
        spans = json.loads(r["spans"])
        assert isinstance(spans, list) and len(spans) <= 80
    successes = sum(x["ok"] for x in responses)
    decisions = Counter()
    decisions[("authorization", "AUTH")] = 3 * len(stages)
    decisions[("authorization", "FORBIDDEN")] = sum(stage["roleDenied"] == 403 for stage in stages)
    if ran_experiment:
        decisions.update(
            {
                ("search_restaurants", None): 12,
                ("get_menu", None): 12,
                ("generate_meal_plan", None): 2,
                ("validate_dish", None): 2,
            }
        )
    if state == "committed":
        once = {6: 5, 7: 1, 26: 2, 27: 4, 28: 1, 42: 28, 43: 29, 44: 18, 47: 1, 52: 2, 57: 2, 58: 1, 61: 2}
        per_call = {6: 1, 26: 1, 27: 1, 40: 7, 42: 14, 43: 14, 44: 1, 57: 1, 61: 1, 65: 1}
        applied_on_retry = not crashed and point != "after-committed"
        # The first execution already validated these items in its transaction.
        replayed = successes - int(applied_on_retry and i in (26, 27, 42, 43, 44, 57, 61))
        decisions[("validate_dish", None)] += once.get(i, 0) + per_call.get(i, 0) * replayed
        if i in (26, 57) and applied_on_retry:
            decisions[("add_to_cart", None)] += 1
        if i in (28, 29) or i >= 58:
            tool = {28: "place_order", 29: "cancel_order"}.get(i, req["route"])
            decisions[(tool, None)] += successes
    actual = Counter((e["operation"], e["reason"]) for e in events)
    assert actual == decisions, (i, point, "policy", actual, decisions)
    for e in events:
        op = e["operation"]
        assert baseline - 3000 <= e["at"] <= baseline + 180000 and e["policy_version"] == version
        assert e["workflow_id"] is None
        if op == "authorization":
            assert (e["decision"], e["stage"], e["event_kind"]) == (
                "rejected",
                "security",
                "security_event",
            )
            assert e["rule"] == "security:" + e["reason"].lower() and e["context"] is None
            assert e["amount"] is None and e["lines"] is None
        elif op == "validate_dish":
            assert (e["decision"], e["stage"], e["event_kind"], e["rule"]) == (
                "allow",
                "eligibility",
                "policy_decision",
                "eligibility:passed",
            )
            ctx = json.loads(e["context"])
            [row] = query("SELECT body FROM dishes WHERE id=?", ctx["dishId"])
            dish = json.loads(row["body"])
            assert ctx == dict(dishId=dish["id"], restaurantId=dish["restaurant_id"])
            assert e["amount"] == dish["price"] and e["lines"] is None, (i, "amount")
        else:
            stage = {"place_order": "confirmation consumed", "cancel_order": "cancellation recorded"}.get(
                op, "tool"
            )
            assert (e["decision"], e["event_kind"], e["stage"], e["rule"]) == (
                "accepted",
                "tool_outcome",
                stage,
                "tool:" + op + ":allow",
            )
            if e["amount"] is not None:
                assert e["amount"] >= 0
            if e["lines"] is not None:
                assert e["lines"] >= 0
            if e["context"] is not None:
                assert set(json.loads(e["context"])) <= {"message", "status", "requiresRenewal"}
    return dict(
        traces=len(traces),
        policy=len(events),
        operations=dict(Counter(e["operation"] for e in events)),
        statuses=dict(Counter(r["status"] for r in traces)),
    )
