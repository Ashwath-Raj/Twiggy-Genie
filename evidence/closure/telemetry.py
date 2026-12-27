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
        once = {
            6: 5,
            7: 1,
            26: 2,
            27: 4,
            28: 1,
            42: 28,
            43: 29,
            44: 18,
            47: 1,
            52: 2,
            57: 2,
            58: 1,
            61: 2,
        }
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

    # Derive policy payloads from the authoritative inputs and linked resources.
    # Never use the policy row itself to decide which dish or amount was expected.
    def changed(table):
        [value] = query(f"SELECT * FROM main.{table} EXCEPT SELECT * FROM prior.{table}")
        return value

    def catalogue_price(key):
        [row] = query("SELECT body FROM dishes WHERE id=?", key)
        return json.loads(row["body"])["price"]

    def basket(items):
        return sum(catalogue_price(x["did"]) * x["qty"] for x in items)

    expected_payload = {}
    validated = Counter()
    if ran_experiment:
        # The fixed daily-lunch fixture has a single independently pinned choice.
        chosen = "D1817"
        total = catalogue_price(chosen)
        validated[chosen] = 2
        expected_payload["generate_meal_plan"] = (total, None, None)
        if state == "committed":
            result = json.loads(changed("control_experiments")["result"])
            for arm in ("baseline", "candidate"):
                [plan] = [s for s in result[arm]["samples"] if s["suiteId"] == "planning"]
                assert plan["candidates"] == [chosen] and plan["evidence"]["total"] == total
    if state == "committed":
        if i in (26, 57, 60, 61):
            [account] = query(
                "SELECT uid FROM prior.sessions WHERE hash=?",
                sha256(req["auth"].split()[-1].encode()).hexdigest(),
            )
            lines = query("SELECT did,qty FROM cart WHERE uid=?", account["uid"])
            op = {26: "add_to_cart", 57: "add_to_cart", 60: "remove_from_cart", 61: "update_cart_item"}[
                i
            ]
            expected_payload[op] = (basket(lines), len(lines), None)
        if i in (28, 29, 58, 59):
            order = changed("orders")
            items = json.loads(order["receipt"])["items"]
            placed = i in (28, 58)
            op = "place_order" if placed else "cancel_order"
            expected_payload[op] = (
                sum(catalogue_price(x["id"]) * x["quantity"] for x in items),
                len(items),
                {"status": "PLACED" if placed else "CANCELLED"},
            )
            if placed:
                validated.update(x["id"] for x in items)
        if i == 63:
            group = changed("group_members")["gid"]
            expected_payload["join_group_order"] = (
                basket(query("SELECT did,qty FROM group_lines WHERE gid=?", group)),
                None,
                None,
            )
        if i in (6, 7, 26, 27, 47, 52, 57, 61):
            table = {
                6: "cart",
                7: "proposals",
                26: "cart",
                27: "cart",
                47: "draft_reminders",
                52: "group_lines",
                57: "cart",
                61: "cart",
            }[i]
            if i in (7, 47):
                key = json.loads(req["body"])["dish_id"]
            else:
                key = changed(table)["did"]
            validated[key] = decisions[("validate_dish", None)]
        if i in (40, 42, 43, 44, 65):
            if i == 44:
                origin = changed("planned_cart_origins")
                [entry] = query(
                    "SELECT body FROM meal_plans WHERE id=? AND uid=?", origin["plan_id"], origin["uid"]
                )
            else:
                entry = changed("meal_plans")
            slots = json.loads(entry["body"])["slots"]
            if i == 65:
                expected_payload["generate_meal_plan"] = (
                    sum(catalogue_price(s["dish_id"]) * s["quantity"] for s in slots),
                    None,
                    None,
                )
            rounds = 1 if i == 44 else (2 + replayed if i in (42, 43) else successes)
            for slot in slots:
                validated[slot["dish_id"]] += rounds
            if i == 43:
                validated[json.loads(req["body"])["dish_id"]] += 1
            if i == 44:
                validated[origin["did"]] += 4 + replayed
    assert validated == Counter(
        json.loads(e["context"])["dishId"] for e in events if e["operation"] == "validate_dish"
    ), (i, point, "wrong eligibility checks")

    # Successful requests have an exact ordered list of policy/MCP spans.
    # A killed request can persist its decisions but has no finish callback.
    combinations = Counter()
    if ran_experiment:
        combinations[("search_restaurants", 0)] = 12
        combinations[("get_menu", 0)] = 12
        combinations[("generate_meal_plan", 1)] = 2
        combinations[(None, 0)] = 4  # SDK initialization and notifications
    call = req["route"] if i >= 57 else None
    per_request = {6: 1, 26: 1, 27: 1, 40: 7, 42: 14, 43: 14, 44: 1, 57: 1, 61: 1, 65: 1}.get(i, 0)
    writes = int(state == "committed" and not crashed and point != "after-committed")
    initial = {
        6: 6,
        7: 1,
        26: 2,
        27: 4,
        28: 1,
        42: 28,
        43: 29,
        44: 18,
        47: 1,
        52: 2,
        57: 2,
        58: 1,
        61: 2,
    }.get(i, per_request)
    combinations[(call, initial)] += writes
    combinations[(call, per_request)] += successes - writes
    combinations[(None, 0)] += (
        len(responses)
        - successes
        + sum(s["roleDenied"] == 403 and i in (0, 1, 21, 22, 55) for s in stages)
    )
    sequence = Counter()
    ids = set()
    for trace in traces:
        spans = json.loads(trace["spans"])
        tool = None
        validations = 0
        for span in spans:
            assert set(span) == {
                "spanId",
                "parentId",
                "operation",
                "component",
                "started",
                "duration",
                "outcome",
            }
            assert UUID(span["spanId"]).version == 4 and span["spanId"] not in ids
            ids.add(span["spanId"])
            assert span["parentId"] is None and span["outcome"] == "ok"
            assert span["duration"] >= 0 and baseline - 3000 <= span["started"] <= baseline + 180000
            assert tool is None, "transport span must finish the request"
            if span["component"] == "mcp":
                assert trace["route"] == "/mcp" and trace["status"] == 200
                tool = span["operation"]
            else:
                assert (
                    span["component"] == "policy"
                    and span["operation"] == "eligibility:passed"
                    and span["duration"] == 0
                )
                validations += 1
        sequence[(tool, validations)] += 1
    assert sequence == combinations, (i, point, "trace sequence", sequence, combinations)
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
            stage = {
                "place_order": "confirmation consumed",
                "cancel_order": "cancellation recorded",
            }.get(op, "tool")
            assert (e["decision"], e["event_kind"], e["stage"], e["rule"]) == (
                "accepted",
                "tool_outcome",
                stage,
                "tool:" + op + ":allow",
            )
            context = json.loads(e["context"]) if e["context"] is not None else None
            assert (e["amount"], e["lines"], context) == expected_payload.get(op, (None, None, None)), (
                i,
                point,
                "incorrect tool audit",
                op,
            )
    return dict(
        traces=len(traces),
        traceSpans=len(ids),
        eligibilityChecks=sum(validated.values()),
        exactToolPayloads=sum(
            n for (op, _), n in actual.items() if op not in ("authorization", "validate_dish")
        ),
        policy=len(events),
        operations=dict(Counter(e["operation"] for e in events)),
        statuses=dict(Counter(r["status"] for r in traces)),
    )
