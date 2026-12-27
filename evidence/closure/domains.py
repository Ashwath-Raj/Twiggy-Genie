"""Independent effect contract for the captured HTTP/MCP cases.

Each line below declares a complete expected application delta, not a learned
snapshot. '+' inserts one row, '-' removes one, '=' replaces one. The reader
compares every logical SQLite table, including tables outside the manifest.
Generated identities are checked by joining them to the request and related
records. Public evidence contains predicates and cardinalities, never row data.
"""

from collections import Counter
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

# First commit, before delivery of the response or dispatch of asynchronous work.
effects = [
    "+runs +cases:2 +case_text:2 +bench_context +catalogue_snapshots",
    "+runs +cases +case_text",
    "",  # durable vector store lives outside SQLite
    "+catalogue_snapshots +control_evidence +control_experiments",
    "+menu_drafts",
    "+menu_drafts",
    "+accepted_suggestions =cart -proposals =users",
    "+proposals",
    "-dialogue =users",
    "=memory_facts +memory_revisions",
    "+memory_cutoffs -memory_facts +memory_revisions -memory_revisions:2",
    "-preference_episodes",
    "-memory_cutoffs -memory_facts:4 -memory_orders +memory_revisions -memory_revisions:6",
    "+memory_facts +memory_revisions",
    "+control_versions",
    "+control_versions",
    "+simulation_jobs",
    "+simulation_jobs",
    "=simulation_jobs =simulation_arm_journal",
    "-simulation_scenarios",
    "+simulation_scenarios",
    "+food_import_events =food_imports",
    "+food_import_events +food_imports +food_submitted_scope",
    "=dialogue -order_policy =users",
    "-recommendation_feedback -recommendation_feedback_history:2",
    "+recommendation_feedback +recommendation_feedback_history",
    "+cart =users",
    "+cart =users",
    "-cart -confirmations +order_audit +orders =users",
    "-memory_facts:5 -memory_orders +memory_revisions:5 +order_audit =orders",
    "=users",
    "+catalogue_version_audit +catalogue_versions",
    "+catalogue_version_audit =catalogue_versions",
    "+ops_events +restaurant_overrides =restaurants",
    "-confirmations +ops_events +restaurant_weekly_hours =users",
    "+dishes +ops_events",
    "+dish_overrides =dishes +ops_events",
    "+inventory +ops_events",
    "+ops_events =order_simulation",
    "+ops_events +order_audit =orders",
    "+meal_plans +preference_episodes",
    "-meal_plans",
    "+meal_plans",
    "=meal_plans +preference_episodes",
    "+cart +planned_cart_origins +planned_cart_quotes =users",
    "=reminder_notices",
    "+reminder_settings",
    "+draft_reminders +reminder_baskets",
    "=draft_reminders =reminder_baskets",
    "+spending_targets",
    "+group_members +shared_groups",
    "+group_members",
    "+group_lines",
    "-cart =shared_groups =users",
    "-menu_drafts -menu_review_publications",
    "+dish_overrides =dishes +menu_review_publications +ops_events",
    "=menu_drafts",
    "+cart =users",
    "-cart -confirmations +memory_facts:5 +memory_orders +memory_revisions:5 +order_audit +orders =users",
    "-memory_facts:5 -memory_orders +memory_revisions:5 +order_audit =orders",
    "-cart =users",
    "+cart =users",
    "+group_members +shared_groups",
    "+group_members",
    "=users",
    "+meal_plans +preference_episodes",
]
scopes = """
job:bench:suite job:bench:replay job:catalogue:rebuild job:control:experiment job:menu-document job:menu-image
group:decide group:propose chat:reset memory:edit memory:delete memory:delete-episode memory:clear memory:add
control:rollback control:promote simulation:replay simulation:run simulation:cancel simulation:delete simulation:save
food-evidence:review food-evidence:submit order-policy:reset recommendation-feedback:delete recommendation-feedback:set
cart_requests order:reorder order:place order:cancel profile catalogue:stage catalogue:action ops:restaurant ops:schedule
ops:menu:create ops:menu:update ops:stock ops:order:delay ops:order:stage plan_requests plan:delete plan:reuse
plan:substitute plan:prepare reminder:read reminder:settings reminder:create reminder:action spending:target
group_creation_requests group:join group:change group:discard menu-draft:delete menu-draft:publish menu-draft:review
cart_requests order:place order:cancel cart_requests cart_requests group_creation_requests group:join profile plan_requests
""".split()
assert len(effects) == len(scopes) == 66
digest = lambda s: sha256(s.encode()).hexdigest()
load = json.loads
encode = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def receipt_input(i, body, path):
    """Independent canonical input contract, including route and schema defaults.

    The key binds application inputs, which can differ from the transport body.
    Do not import schemas, emit the input or use a stored hash as oracle.
    """

    def fields(obj, keys):
        return {k: obj[k] for k in keys.split() if k in obj}

    def scenario(q):
        s = fields(q, "scenario events seed shopper")
        s["shopper"] = fields(q["shopper"], "diet allergens city budget")
        if "events" in q:
            s["events"] = [
                fields(e, "id kind tick duration priority amount after") for e in q["events"]
            ]
        s.update(units=2, delay=dict(preparation=12, delivery=8), baseline="classic")
        if "candidate" in q:
            s["candidate"] = q["candidate"]
        return s

    if i == 0:
        return fields(body, "name cases profile minimumPassPercent")
    if i in (1, 52, 56):
        return {"id": path[-1], **body}
    if i in (2, 6, 8, 12, 13, 15, 18, 22, 25, 46, 49, 50, 51, 62, 63, 65):
        return body
    if i == 3:
        return dict(**body, allowHosted=False)
    if i in (4, 5):
        source = Path("data/discovery/sample-menu.png")
        return dict(language="eng", sources=[sha256(source.read_bytes()).hexdigest()])
    if i == 7:
        return dict(invitation=digest(body["key"]), data=dict(dish_id=body["dish_id"], quantity=1))
    if i == 9:
        return dict(key=path[-1], input=body)
    if i == 10:
        return dict(key=path[-1])
    if i in (11, 19, 24, 41, 54):
        return dict(id=path[-1])
    if i == 14:
        return dict(expected=body["version"])
    if i in (16, 27, 53):
        return dict(id=path[-2])
    if i == 17:
        return scenario(body)
    if i == 20:
        return dict(name=body["name"], inputs=scenario(body["inputs"]))
    if i == 21:
        return dict(id=path[-2], input=body)
    if i == 23:
        return dict(version=body["version"])
    if i in (26, 57, 60, 61):
        return dict(
            dish_id=body["dish_id"],
            quantity=0 if i == 60 else body["quantity"],
            mode="add" if i in (26, 57) else "set",
        )
    if i in (28, 58):
        return dict(confirmation=body["confirmation_id"])
    if i in (29, 59):
        return dict(id=body["order_id"])
    if i in (30, 64):
        return dict(input=body, partial=i == 64)
    if i == 31:
        r = fields(body["restaurant"], "name cuisine city lat lng open_hours is_open price_band")
        return dict(
            currency=body["currency"],
            source=body["source"],
            restaurantId=body["restaurantId"],
            restaurant=r,
            dishes=body["dishes"],
        )
    if i in (32, 43, 44):
        return {"id": path[-2], **body}
    if i == 33:
        return dict(
            r=path[3], changes={"open_hours": body["open_hours"]}, enforce_hours=body["enforce_hours"]
        )
    if i == 34:
        return dict(restaurant=path[3], schedule=body["schedule"])
    if i == 35:
        return dict(
            r=path[3],
            input=fields(body, "name veg_type jain_friendly spice_level allergens price prep_minutes"),
        )
    if i == 36:
        return dict(r=path[3], id=path[-1], patch=body)
    if i == 37:
        return dict(r=path[3], id=path[-2], **body)
    if i == 38:
        return dict(r=path[3], id=path[-2], delay=body)
    if i == 39:
        return dict(r=path[3], id=path[-1], stage=body["stage"])
    if i == 40:
        return fields(body, "name start days meals budget")
    if i == 42:
        return dict(source=path[-2], start=body["start"])
    if i == 45:
        return {"id": path[-2], **body}
    if i == 47:
        return dict(**fields(body, "label due repeat dish_id"), quantity=1)
    if i == 48:
        return dict(target=path[-1], action=body["action"])
    if i == 55:
        return dict(id=path[-2], **fields(body, "restaurant revision rows"))
    raise AssertionError(("unmapped receipt", i))


def unpack(i):
    wanted = {}
    for token in effects[i].split():
        field, _, n = token[1:].partition(":")
        change = wanted.setdefault(field, [0, 0])
        for j, direction in enumerate("+-"):
            if token[0] in (direction, "="):
                change[j] += int(n or 1)
    return wanted


def receipt_limits(value, profile, policy):
    """Recompute the receipt contract from independent pre-operation rows."""
    priority = ("nonveg", "eggetarian", "veg", "jain")
    diet = max((profile["diet"], policy.get("diet", profile["diet"])), key=priority.index)
    expected = dict(
        diet=diet,
        allergens=sorted(set(profile["allergens"]).union(policy["allergens"])),
        budget=min(profile["budget"], policy.get("budget", profile["budget"])),
        unresolved=bool(profile.get("unresolved") or policy.get("unresolved")),
    )
    if "perItemPrice" in policy:
        expected["perItemPrice"] = policy["perItemPrice"]
        assert all(i["price"] <= policy["perItemPrice"] for i in value["items"])
    assert set(value) == {
        "items",
        "total",
        "version",
        "eta",
        "subtotal",
        "delivery_fee",
        "tax",
        "discount",
        "limits",
        "destination",
        "city",
    }
    assert value["limits"] == expected and value["limits"]["unresolved"] is False
    assert type(value["limits"]["budget"]) in (int, float) and value["total"] <= expected["budget"]
    assert value["city"] == profile["city"]
    assert value["destination"] == (
        profile["addresses"][0]["label"] if profile["addresses"] else profile["city"] + " centre"
    )
    for item in value["items"]:
        assert item["city"] == profile["city"] and item["available"] is True
        assert not set(expected["allergens"]).intersection(item["allergens"])
        if diet in ("veg", "jain"):
            assert item["veg_type"] == "veg"
        if diet == "jain":
            assert item["jain_friendly"] is True
        if diet == "eggetarian":
            assert item["veg_type"] != "nonveg"


def inspect_projection(source, file, installed):
    live = file.with_name(file.name + ".catalogue-v1-postgres")
    entries = list(file.parent.glob(file.name + ".catalogue-v*-postgres*"))
    if not installed:
        assert not entries
        return None
    assert entries == [live] and (live / "PG_VERSION").is_file()
    # Starting PGlite can itself write metadata. Keep the evidence intact.
    with tempfile.TemporaryDirectory() as work:
        copy = shutil.copytree(live, Path(work) / "read")
        output = subprocess.check_output(
            ["node", "evidence/closure/projection.mjs", source, copy],
            timeout=120, text=True,
        )
        return load(output)


def inspect(db, source, file, i, owner, state, at_crash, recovered_absence, point):
    request = load(source.with_suffix(".json").read_text())
    try:
        body = load(request.get("body", "{}"))
        if i >= 57:
            body = body["params"]["arguments"]
    except (TypeError, ValueError):
        body = {}
    path = request["path"].split("?")[0].split("/")
    session = digest(request["auth"].split()[-1])

    def sql(s, *args):
        return db.execute(s, args).fetchall()

    def scalar(s, *args):
        [(v,)] = sql(s, *args)
        return v

    def diff(t, old=False):
        lhs, rhs = ("prior", "main") if old else ("main", "prior")
        # Each restart probe deliberately creates an unrelated evaluation user
        # and temporary credentials. Never mask changes to pre-existing accounts.
        where = (
            " WHERE id IN (SELECT id FROM prior.users)"
            if t == "users"
            else (" WHERE uid IN (SELECT id FROM prior.users)" if t == "sessions" else "")
        )
        return f'SELECT * FROM {lhs}."{t}"{where} EXCEPT SELECT * FROM {rhs}."{t}"{where}'

    def rows(t, old=False):
        cur = db.execute(diff(t, old))
        return [dict(zip([c[0] for c in cur.description], r)) for r in cur]

    def pick(t, old=False):
        [v] = rows(t, old)
        return v

    def dish(key):
        return load(scalar("SELECT body FROM dishes WHERE id=?", key))

    def unchanged(t, *exceptions):
        a, b = pick(t), pick(t, True)
        assert {k for k in a if a[k] != b[k]} <= set(exceptions), t

    logical = [
        name
        for (name,) in sql(
            "SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB 'case_text_*' ORDER BY name"
        )
    ]
    assert logical == [
        n
        for (n,) in sql(
            "SELECT name FROM prior.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB 'case_text_*' ORDER BY name"
        )
    ]
    actual = {}
    for name in logical:
        if name in ("request_traces", "control_policy_events"):
            continue
        pair = [scalar("SELECT count(*) FROM (" + diff(name, old) + ")") for old in [False, True]]
        if any(pair):
            actual[name] = pair
    committed = state == "committed"
    wanted = unpack(i) if committed else {}
    if committed and i in (28, 58) and sql("SELECT 1 FROM prior.order_policy WHERE uid=?", owner):
        wanted["order_policy"] = [0, 1]
    ledger = scopes[i] if scopes[i].endswith("_requests") else "mutation_receipts"
    if state != "absent":
        wanted[ledger] = [1, 0]
    if not committed and i == 18:
        wanted["simulation_arm_journal"] = [1, 1]
    if committed and i in (16, 17) and not at_crash:
        job = pick("simulation_jobs")
        context = load(job["context"])["inputs"]
        arms = 2 if context.get("candidate") else 1
        wanted.update(simulation_runs=[1, 0], simulation_arm_journal=[arms, 0])
        # The composed scenario projects overlapping rules into tick state.
        # An ordinary scenario records one scenario-event per profile.
        if i == 16:
            assert context["scenario"] == "composed" and arms == 1
            assert max(e["tick"] + e["duration"] for e in context["events"]) == 7
            wanted.update(simulation_event_journal=[1, 0], simulation_event_effects=[7, 0])
        else:
            assert context["scenario"] == "delivery" and arms == 2
            wanted.update(simulation_event_effects=[2, 0])
    # Derive expected side effects from the injection point, independently of
    # what survived. A reservation alone has not yet started the job.
    late = state == "reserved" and point in ("before-committed", "before-job-result")
    if i in (0, 3) and late:
        wanted["catalogue_snapshots"] = [1, 0]
    assert actual == wanted, (
        i,
        state,
        "delta",
        {
            t: (wanted.get(t), actual.get(t))
            for t in set(actual) | set(wanted)
            if actual.get(t) != wanted.get(t)
        },
    )
    notes = ["exhaustive relational delta", "key ownership and receipt"]
    deadline = int(source.stat().st_mtime * 1000)
    if "catalogue_snapshots" in actual:
        snapshot = pick("catalogue_snapshots")
        assert snapshot["id"] == digest(snapshot["body"])
        # Both fixture accounts start with the unaugmented catalogue.
        assert scalar("SELECT count(*) FROM prior.food_active") == 0
        expected_rows = {
            table: [list(row) for row in sql(f"SELECT {cols} FROM prior.{table} ORDER BY 1")]
            for table, cols in (
                ("restaurants", "id,city,body"),
                ("dishes", "id,rid,body,available"),
                ("inventory", "did,enabled,units"),
                ("restaurant_hours_policy", "rid,enforce"),
                ("restaurant_weekly_hours", "rid,body"),
                ("restaurant_fulfillment", "rid,manual"),
                ("restaurant_simulation", "rid,preparation,delivery"),
            )
        }
        assert len(expected_rows["restaurants"]) == 120 and len(expected_rows["dishes"]) == 3000
        assert load(snapshot["body"]) == dict(
            version=2, rows=expected_rows, food=dict(dishes={}, sources={}, requireReviewed=False)
        )
        notes.append("immutable snapshot of all seven prior catalogue tables and food evidence")
    answer = None
    if state != "absent":
        receipt = pick(ledger)
        assert receipt["uid"] == owner
        assert deadline - 3000 <= receipt["expires"] - 86400000 <= deadline + 180000, (i, "lifetime")
        assert receipt.get("body_hash", receipt.get("input")) == digest(
            encode(receipt_input(i, body, path))
        ), (i, "canonical input")
        notes.append("exact normalized request signature and expiry")
        if ledger == "mutation_receipts":
            assert receipt["scope"] == scopes[i]
            answer = load(receipt["response"])
            assert (answer is None) == (state == "reserved")
    report = dict(tables=len(logical) - 2, delta=actual, scope=scopes[i], checks=notes)
    if i == 2:
        report["projection"] = inspect_projection(source, file, committed or late)
        notes.append(
            "46 families, fingerprints, documents, 384-dimensional vectors and three indexes"
            if committed or late else "no published or staging store"
        )
    if i == 18:
        # Startup recovers the already-running fixture once. A rolled-back
        # cancellation requires exactly one additional attempt on recovery,
        # regardless of the two concurrent callers contending for the job.
        arm = pick("simulation_arm_journal")
        old = pick("simulation_arm_journal", True)
        attempts = old["attempts"] + 1 + int(recovered_absence)
        assert old["attempts"] == 1 and arm == dict(old, attempts=attempts)
        assert arm["result"] is None and arm["position"] == 0
        assert sql("SELECT uid,status FROM simulation_jobs WHERE id=?", arm["job"]) == [
            (owner, "cancelled" if committed else "running")
        ]
        notes.append("exact startup attempts " + str(attempts) + " and no completed arm")
    if not committed:
        notes.append("no completed resource or duplicate business output")
        return report
    if "users" in actual:
        account, old = pick("users"), pick("users", True)
        unchanged("users", "profile", "version")
        assert account["version"] == old["version"] + 1
        assert account["id"] == (pick("confirmations", True)["uid"] if i == 34 else owner)
        if i in (30, 64):
            assert load(account["profile"]) == ({**load(old["profile"]), **body} if i == 64 else body)
            assert answer == {"removed": []}
        else:
            assert account["profile"] == old["profile"]
        notes.append("correct account version and profile")
    if i in (6, 8, 9, 10, 11, 12, 13, 19, 23, 24, 33, 34, 36, 37, 38, 39, 41, 45, 46, 52, 54):
        assert answer == {"ok": True}, (i, "ack")
    if i < 6:
        ref = answer["reference"]
        if i in (0, 1):
            run = pick("runs")
            metrics = load(run["metrics"])
            cases = rows("cases")
            assert ref == (
                {"id": run["id"]} if i == 0 else {"id": run["id"], "mode": "current-fixture"}
            )
            ids = body["cases"] if i == 0 else [body["id"]]
            assert metrics["n"] == len(ids) == len(cases)
            assert sorted(r["id"] for r in cases) == sorted(ids)
            assert metrics["passed"] == sum(r["passed"] for r in cases)
            assert all(r["run"] == run["id"] for r in cases)
            for case in cases:
                record = load(case["record"])
                assert record["id"] == case["id"] and record["passed"] == bool(case["passed"])
                assert record["category"] == case["category"]
                [index] = [r for r in rows("case_text") if r["id"] == record["id"]]
                assert index["run"] == run["id"] and record["input"] in index["content"]
                if i == 1:
                    assert (
                        load(
                            scalar(
                                "SELECT record FROM prior.cases WHERE run=? AND id=?",
                                body["runId"],
                                body["id"],
                            )
                        )["input"]
                        == record["input"]
                    )
            if i == 0:
                context = pick("bench_context")
                ctx = load(context["context"])
                assert context["run_id"] == run["id"] and ctx["catalogue"]["id"] == snapshot["id"]
                assert [r["id"] for r in ctx["fixtures"]] == ids
                assert all(ctx[k] == body[k] for k in ("profile", "minimumPassPercent", "name"))
                assert ctx["build"] == run["build"] and ctx["dataset"] == run["dataset"]
            notes.append("run, cases, full-text index, metric totals and provenance")
        if i == 2:
            assert ref == dict(
                mode="disk",
                failure=None,
                refreshed=ref["refreshed"],
                rebuilding=False,
                durableConfigured=True,
            )
            assert (
                ref["refreshed"] > 0
                and len(list(file.parent.glob(file.name + ".catalogue-v*-postgres/PG_VERSION"))) == 1
            )
            notes.append("one installed durable vector store and completed reference")
        if i == 3:
            experiment = pick("control_experiments")
            evidence = pick("control_evidence")
            result = load(experiment["result"])
            assert ref == dict(id=experiment["id"]) and evidence["experiment"] == experiment["id"]
            assert evidence["digest"] == digest(experiment["result"])
            assert result["catalogue"] == snapshot["id"]
            for name in ("baseline", "candidate"):
                arm = result[name]
                assert arm["configuration"] == body[name] and arm["snapshot"]["key"] == experiment[name]
                samples = arm["samples"]
                assert len(samples) == 7 and len({(r["suiteId"], r["id"]) for r in samples}) == 7
                for field in ["calls", "violations", "cost", "ms"]:
                    assert arm[field] == sum(s[field] for s in samples)
                assert arm["passed"] == sum(s["hit"] and not s["violations"] for s in samples)
            notes.append("paired arm samples, digest, metrics and immutable catalogue")
        if i in (4, 5):
            draft = pick("menu_drafts")
            assert ref == dict(draftId=draft["id"])
            assert (
                draft["uid"] == owner
                and not draft["revision"]
                and draft["review"] is None
                and draft["reviewed_at"] is None
            )
            original = load(draft["original"])
            assert (
                original["source"]["checksum"]
                == sha256(Path("data/discovery/sample-menu.png").read_bytes()).hexdigest()
            )
            assert original["source"]["language"] == "eng"
            assert not original["entries"] and [x["text"] for x in original["unmatched"]] == [
                "Masala Dosa",
                "Lemon Rice",
            ]
            assert " ".join(original["text"].split()) == "Masala Dosa Lemon Rice"
            notes.append("input checksum, original OCR rows, owner, initial review")
    if i == 6:
        proposal = pick("proposals", True)
        item = load(proposal["body"])
        assert proposal["uid"] == owner and proposal["id"] == body["id"] and body["accept"]
        assert pick("accepted_suggestions") == dict(
            host=owner, guest=proposal["guest"], did=item["dish_id"], qty=item["quantity"]
        )
        line, old = pick("cart"), pick("cart", True)
        assert (
            line == {**old, "qty": old["qty"] + item["quantity"]}
            and line["did"] == item["dish_id"]
            and line["uid"] == owner
        )
        notes.append("guest, host, proposal removal, attributed quantity and cart")
    if i == 7:
        proposal = pick("proposals")
        assert answer == {"sent": True}
        inviter = scalar("SELECT uid FROM prior.invitations WHERE hash=?", digest(body["key"]))
        assert proposal["uid"] == inviter != owner and proposal["guest"] == owner
        assert load(proposal["body"]) == dict(dish_id=body["dish_id"], quantity=body.get("quantity", 1))
        assert deadline - 3000 <= proposal["expires"] - 3600000 <= deadline + 180000
        notes.append("invitation owner, guest, quantity, expiration")
    if i == 8:
        assert pick("dialogue", True)["uid"] == owner
        notes.append("owner dialogue cleared and version advanced")
    if i in (9, 10, 12, 13):
        action = {
            9: "user correction",
            10: "preference deleted",
            12: "all preference memory deleted",
            13: "user preference saved",
        }[i]
        revision = pick("memory_revisions")
        assert revision["uid"] == owner and revision["action"] == action
        if i in (9, 13):
            row = pick("memory_facts")
            val = load(row["body"])
            assert (
                row["uid"] == owner
                and val["source"] == "user"
                and val["confidence"] == 1
                and val["orderIds"] == []
            )
            assert (
                row["key"]
                == val["key"]
                == revision["key"]
                == digest(
                    val["kind"] + "|" + ("" if val["kind"] == "price_range" else val["value"].lower())
                )
            )
            assert revision["detail"] == val["value"] == body["value"]
            if i == 9:
                assert pick("memory_facts", True)["key"] == path[-1]
            else:
                assert val["kind"] == body["kind"]
        else:
            assert revision["key"] is None and revision["detail"] is None
            assert all(
                r["uid"] == owner
                for t in ("memory_facts", "memory_orders", "memory_revisions", "memory_cutoffs")
                for r in rows(t, True)
            )
            if i == 10:
                cutoff = pick("memory_cutoffs")
                assert cutoff == dict(
                    uid=owner,
                    key=path[-1],
                    seq=scalar("SELECT COALESCE(MAX(seq),0) FROM memory_orders WHERE uid=?", owner),
                )
                assert all(r["key"] == path[-1] for r in rows("memory_revisions", True))
        notes.append("memory origin, key, revision details, erased scope and inference cutoff")
    if i == 11:
        removed = pick("preference_episodes", True)
        assert (removed["uid"], removed["id"]) == (owner, path[-1])
        notes.append("exact episode removed")
    if i in (14, 15):
        entry = pick("control_versions")
        assert answer == {"variant": entry["variant"]}
        if i == 14:
            [(active, previous)] = sql(
                "SELECT variant,previous FROM prior.control_versions WHERE id=?", body["version"]
            )
            assert (entry["variant"], entry["previous"], entry["experiment"]) == (
                previous,
                active,
                None,
            )
        else:
            assert (entry["variant"], entry["previous"]) == sql(
                "SELECT candidate,baseline FROM prior.control_experiments WHERE id=?", body["id"]
            )[0]
        notes.append("version transition and experiment provenance")
    if i in (16, 17, 18):
        job = pick("simulation_jobs")
        assert answer == dict(id=job["id"]) and job["uid"] == owner
        context = load(job["context"])
        if i == 16:
            assert context["replayOf"] == path[-2]
            assert (
                context["inputs"]
                == load(
                    scalar(
                        "SELECT report FROM prior.simulation_runs WHERE id=? AND uid=?", path[-2], owner
                    )
                )["inputs"]
            )
        elif i == 17:
            assert all(context["inputs"][k] == v for k, v in body.items())
        else:
            unchanged("simulation_jobs", "status")
            assert arm["job"] == job["id"] and job["status"] == "cancelled"
        if i in (16, 17):
            assert job["status"] == ("pending" if at_crash else "complete")
        if i in (16, 17) and not at_crash:
            result = pick("simulation_runs")
            assert all(job[k] == result[k] for k in ["id", "uid", "started"])
            run = load(result["report"])
            assert run["inputs"] == context["inputs"]
            assert run["id"] == job["id"] and run["started"] == job["started"]
            assert run.get("replayOf") == context.get("replayOf")
            assert all(run[k] == context[k] for k in ("build", "dataset"))
            assert [r["variant"] for r in run["results"]] == (
                ["classic"] if i == 16 else ["classic", "catalogue"]
            )
            for arm_result in run["results"]:
                assert arm_result["passed"] is True and arm_result["receipts"] == 1
                assert (arm_result["calls"], arm_result["finalState"]) == (
                    (4, "PLACED") if i == 16 else (3, "DELIVERED")
                )
            events = sorted(rows("simulation_event_effects"), key=lambda r: (r["position"], r["tick"]))
            for e in events:
                assert (
                    e["job"] == job["id"]
                    and e["worker_id"] == job["id"] + ":" + str(e["position"]) + ":1"
                )
                assert (e["attempt"], e["state"], e["failure_reason"]) == (1, "completed", None)
                assert job["started"] <= e["updated"] <= deadline + 180000
            if i == 16:
                # Fixture price 20 at ticks 1..4, price 30 wins on tick 2.
                # Demand consumes both available units on ticks 2..5.
                def projection(t):
                    return dict(
                        closed=False,
                        units=0 if 2 <= t <= 5 else 2,
                        priceDelta=30 if t == 2 else (20 if 1 <= t <= 4 else 0),
                        preparation=0,
                        delivery=0,
                        transport="offline" if t in (1, 2, 3, 4, 6) else "online",
                    )

                for t, e in enumerate(events, 1):
                    assert (e["position"], e["tick"], e["event_id"], e["effect_id"]) == (
                        0,
                        t,
                        "composed-tick-" + str(t),
                        "timeline-apply-" + str(t),
                    )
                    assert load(e["before_state"]) == projection(t - 1) and load(
                        e["after_state"]
                    ) == projection(t)
                journal = pick("simulation_event_journal")
                assert (journal["job"], journal["position"], journal["tick"]) == (job["id"], 0, 7)
                assert load(journal["checkpoint"]) == dict(
                    tick=7,
                    challenged=True,
                    unexpected=False,
                    prematureReceipts=0,
                    calls=2,
                    trace=run["results"][0]["trace"][:31],
                )
            else:
                for position, e in enumerate(events):
                    assert (e["position"], e["tick"], e["event_id"], e["effect_id"]) == (
                        position,
                        1,
                        "delivery",
                        "scenario-event",
                    )
                    assert load(e["before_state"]) == dict(scenario="delivery", receipts=0)
                    assert load(e["after_state"]) == dict(scenario="delivery", applied=True)
            notes.append(
                "exact per-tick projections, durable worker evidence and simulated receipt counts"
            )
            for r in rows("simulation_arm_journal"):
                assert (
                    r["job"] == job["id"]
                    and r["attempts"] == 1
                    and load(r["result"]) == run["results"][r["position"]]
                )
        notes.append("Twin job identity, exact inputs, dispatch state and attempt journal")
    if i == 19:
        deleted = pick("simulation_scenarios", True)
        assert deleted["id"] == path[-1] and deleted["uid"] == owner
        notes.append("scenario owner and removal")
    if i == 20:
        scenario = pick("simulation_scenarios")
        assert answer == {"id": scenario["id"]}
        assert all(load(scenario["inputs"])[k] == v for k, v in body["inputs"].items())
        notes.append("scenario name, owner, request settings and ID")
    if i in (21, 22):
        batch = pick("food_imports")
        event = pick("food_import_events")
        assert event["batch"] == batch["id"] == answer["id"] and event["actor"] == owner
        assert batch["status"] == event["status"] == answer["status"]
        if i == 21:
            unchanged("food_imports", "status", "reviewed_at", "reviewed_by", "rationale")
            assert batch["id"] == path[-2] and batch["status"] == "rejected"
            assert (
                batch["reviewed_by"] == owner
                and batch["rationale"] == event["reason"] == body["rationale"]
            )
        else:
            assert batch["submitted_by"] == owner and batch["status"] == "pending_review"
            assert load(batch["payload"]) == body
            assert (
                batch["checksum"]
                == answer["checksum"]
                == digest(json.dumps(body, sort_keys=True, ensure_ascii=False, separators=(",", ":")))
            )
            assert answer["counts"] == {k: len(body[k]) for k in ["sources", "ingredients", "recipes"]}
            assert answer["errors"] == [] and [w["path"] for w in answer["warnings"]] == [
                "ingredients.0.allergens",
                "recipes.0.crossContact",
                "ingredients.0.source",
                "ingredients.0.allergens.0.source",
                "recipes.0.source",
                "recipes.0.nutrition.0.source",
            ]
            row = pick("food_submitted_scope")
            assert row["batch"] == batch["id"] and row["dish"] == body["recipes"][0]["dishId"]
            d = dish(row["dish"])
            assert row["signature"] == digest(
                encode(
                    [
                        d["restaurant_id"],
                        d["name"],
                        d["veg_type"],
                        d["jain_friendly"],
                        sorted(d["allergens"]),
                    ]
                )
            )
        notes.append("review status, attribution, batch contents and dish scope")
    if i == 23:
        prior = load(pick("dialogue", True)["state"])
        assert load(pick("dialogue")["state"]) == dict(turns=prior["turns"], filters={}, choices=[])
        assert pick("order_policy", True)["uid"] == account["id"]
        notes.append("expired restrictions and choices, retained transcript")
    if i in (24, 25):
        vote = pick("recommendation_feedback", i == 24)
        history = rows("recommendation_feedback_history", i == 24)
        assert vote["uid"] == owner and all(
            r["uid"] == owner and r["dish_id"] == vote["dish_id"] for r in history
        )
        if i == 24:
            assert vote["dish_id"] == path[-1]
        else:
            assert vote == dict(
                uid=owner, dish_id=body["dish_id"], value=body["value"], at=answer["at"]
            )
            assert all(history[0][k] == v for k, v in vote.items())
        notes.append("rating and feedback history identity and timestamp")
    if i in (26, 57, 60, 61):
        entry = pick("cart", i == 60)
        assert entry["uid"] == owner and entry["did"] == body["dish_id"]
        args = dict(
            dish_id=body["dish_id"],
            quantity=0 if i == 60 else body.get("quantity", 1),
            mode="set" if i >= 60 else "add",
        )
        assert receipt["body_hash"] == digest(encode(args))
        notes.append("absolute line quantity, normalized request and invalidation")
    if i == 27:
        assert answer == dict(id=path[-2])
        assert scalar("SELECT uid FROM prior.orders WHERE id=?", answer["id"]) == owner
        notes.append("reordered receipt owner and all quantities")
    if i in (28, 29, 39, 58, 59):
        order = pick("orders")
        audit = pick("order_audit")
        value = load(order["receipt"])
        assert order["id"] == audit["oid"] and order["status"] == audit["status"]
        assert (
            value["total"]
            == value["subtotal"]
            == sum(x["quantity"] * x["price"] for x in value["items"])
        )
        assert all(value[k] == 0 for k in ("tax", "delivery_fee", "discount"))
        for x in value["items"]:
            assert (
                x["subtotal"] == x["quantity"] * x["price"]
                and x["restaurant_id"] == dish(x["id"])["restaurant_id"]
            )
        if i in (28, 58):
            token = pick("confirmations", True)
            assert token["hash"] == order["confirmation"] == digest(body["confirmation_id"])
            assert token["session"] == session and token["uid"] == order["uid"] == owner
            assert token["version"] == value["version"] == account["version"] - 1
            assert (
                order["id"] == answer and audit["previous"] is None and audit["source"] == "placement"
            )
            assert (
                order["created"] == audit["recorded"]
                and token["issued"] <= order["created"] < token["expires"]
            )
            assert all(all(x[k] == v for k, v in dish(x["id"]).items()) for x in value["items"])
            # Verify the full approved cart, including fields not recoverable from the current
            # product projection. The preview fingerprint predates every crash and retry.
            profile = load(scalar("SELECT profile FROM prior.users WHERE id=?", owner))
            policies = sql("SELECT body FROM prior.order_policy WHERE uid=?", owner)
            assert len(policies) <= 1
            policy = load(policies[0][0]) if policies else {"allergens": []}
            assert not sql("SELECT 1 FROM order_policy WHERE uid=?", owner)
            receipt_limits(value, profile, policy)
            lines = sql("SELECT did,qty FROM prior.cart WHERE uid=? ORDER BY rowid", owner)
            assert lines and lines == [(x["id"], x["quantity"]) for x in value["items"]]
            assert not sql("SELECT 1 FROM cart WHERE uid=?", owner)
            assert value["eta"] == max(x["eta"] for x in value["items"])
            assert token["renewed"] == int(value["total"] > 2000)
            assert token["expires"] - token["issued"] == 300000
            assert token["fingerprint"] == digest(encode([owner, session, profile, policy, value]))
            notes.extend(
                [
                    "entire receipt matches prior approved fingerprint, quantities and TTL",
                    "exact pre-order diet, allergen union, budget, unresolved flag, destination and policy removal",
                ]
            )
        else:
            unchanged("orders", "status")
            assert (
                audit["previous"] == pick("orders", True)["status"] and audit["source"] == "transition"
            )
            if i == 39:
                assert order["status"] == body["stage"] and order["id"] == path[-1]
            else:
                assert order["id"] == answer["id"] == body["order_id"] and order["uid"] == owner
        if i in (29, 58, 59):
            removing = i != 58
            source_order = pick("memory_orders", removing)
            assert source_order["oid"] == order["id"] and source_order["uid"] == owner
            item = value["items"][0]
            learned = {
                "dish": item["name"],
                "restaurant": item["restaurant"],
                "cuisine": item["cuisine"],
                "spice": str(item["spice_level"]),
                "typical": str(value["total"]),
            }
            facts = rows("memory_facts", removing)
            for f in facts:
                fact = load(f["body"])
                assert f["uid"] == owner and fact["value"] == learned.pop(fact["kind"])
                assert f["key"] == fact["key"] == digest(fact["kind"] + "|" + fact["value"].lower())
                assert (
                    fact["orderIds"] == [order["id"]]
                    and fact["source"] == "receipt"
                    and fact["confidence"] == 0.33
                )
            assert not learned
            for rev in rows("memory_revisions"):
                assert rev["uid"] == owner
                if removing:
                    assert (
                        rev["action"] == "evidence expired"
                        and rev["key"] is None
                        and rev["detail"] is None
                    )
                else:
                    [fact] = [load(f["body"]) for f in facts if f["key"] == rev["key"]]
                    assert (
                        rev["action"] == "learned" and rev["detail"] == fact["value"] + " · 1 order(s)"
                    )
        notes.append(
            "receipt arithmetic, dish identities, consent, audit transition, memory source and revisions"
        )
    if i in (31, 32):
        staged = pick("catalogue_versions")
        audit = pick("catalogue_version_audit")
        assert answer == {"id": staged["id"]} and audit["version"] == staged["id"]
        assert staged["fingerprint"] == digest(staged["inputs"]) and audit["actor"] == owner
        if i == 31:
            assert (
                load(staged["inputs"]) == body
                and staged["author"] == owner
                and audit["action"] == "staged"
            )
            assert staged["status"] == "draft"
        else:
            unchanged("catalogue_versions", "status")
            assert staged["id"] == path[-2] and audit["action"] == body["action"] == "approve"
            assert staged["status"] == "approved" and body["fingerprint"] == staged["fingerprint"]
        notes.append("catalogue payload digest, status and actor audit")
    if 33 <= i <= 39 or i == 55:
        event = pick("ops_events")
        rid = body["restaurant"] if i == 55 else path[3]
        assert event["uid"] == owner and event["rid"] == rid
        action = event["action"]
        detail = event["detail"]
        if i == 33:
            assert action == "restaurant updated" and load(detail) == body
            before = load(pick("restaurants", True)["body"])
            assert pick("restaurant_overrides")["rid"] == rid == pick("restaurants")["id"]
            assert (
                load(pick("restaurant_overrides")["body"])
                == load(pick("restaurants")["body"])
                == {**before, "open_hours": body["open_hours"]}
            )
        if i == 34:
            schedule = pick("restaurant_weekly_hours")
            assert action == "service schedule updated" and load(detail) == body["schedule"] == load(
                schedule["body"]
            )
            assert schedule["rid"] == rid
            assert (
                scalar(
                    "SELECT COUNT(*) FROM cart c JOIN dishes d ON d.id=c.did WHERE c.uid=? AND d.rid=?",
                    account["id"],
                    rid,
                )
                > 0
            )
        if i == 35:
            row = pick("dishes")
            assert row["id"] == answer and row["rid"] == rid and row["available"] == 1
            assert load(row["body"]) == dict(body, id=answer, restaurant_id=rid, rating=0)
            assert action == "dish created" and detail == answer + " " + body["name"]
        if i in (36, 55):
            row = pick("dishes")
            before = pick("dishes", True)
            override = pick("dish_overrides")
            unchanged("dishes", "body")
            if i == 55:
                publication = pick("menu_review_publications")
                prior = load(scalar("SELECT review FROM prior.menu_drafts WHERE id=?", path[-2]))
                assert publication == dict(id=path[-2], revision=body["revision"])
                assert answer == dict(ok=True, updated=len(body["rows"]))
                price = prior[body["rows"][0]["index"]]["price"]
                assert action == "reviewed menu price published"
                target = body["rows"][0]["dish"]
                suffix = " · " + path[-2] + " revision " + str(body["revision"])
            else:
                price = body["price"]
                target = path[-1]
                assert action == "dish updated"
                suffix = ""
            assert row["id"] == override["did"] == target and row["rid"] == rid
            assert (
                load(row["body"]) == load(override["body"]) == dict(load(before["body"]), price=price)
            )
            assert detail == target + " " + encode({"price": price}) + suffix
        if i == 37:
            assert action == "inventory set" and pick("inventory") == dict(did=path[-2], **body)
            assert detail == path[-2] + " on sale · " + str(body["units"])
        if i == 38:
            assert action == "simulated order delays" and pick("order_simulation") == dict(
                oid=path[-2], **body
            )
            assert detail == path[-2] + " " + encode(body)
        if i == 39:
            assert action == "order advanced" and detail == path[-1] + " " + body["stage"]
        notes.append("operator identity, restaurant scope, exact change, event and override")
    if i in (40, 42, 43, 65):
        row = pick("meal_plans")
        plan = load(row["body"])
        assert plan["id"] == row["id"] and row["uid"] == owner
        assert len(plan["slots"]) == plan["days"] * len(plan["meals"])
        for n, slot in enumerate(plan["slots"]):
            offset, j = divmod(n, len(plan["meals"]))
            assert (
                slot["date"] == (date.fromisoformat(plan["start"]) + timedelta(days=offset)).isoformat()
            )
            assert slot["meal"] == plan["meals"][j]
            assert slot["plannedCost"] == dish(slot["dish_id"])["price"] * slot["quantity"]
        assert sum(s["plannedCost"] for s in plan["slots"]) <= plan["budget"]
        if i in (40, 65):
            assert receipt["plan"] == plan["id"]
            assert all(plan[k] == v for k, v in body.items())
            assert receipt["body_hash"] == digest(encode({k: v for k, v in plan.items() if k in body}))
        else:
            assert answer == dict(id=plan["id"])
            original = load(
                scalar("SELECT body FROM prior.meal_plans WHERE id=? AND uid=?", path[-2], owner)
            )
            if i == 42:
                assert plan["id"] != original["id"] and plan["start"] == body["start"]
                original.update(id=plan["id"], start=plan["start"])
                for old, new in zip(original["slots"], plan["slots"]):
                    old["date"] = new["date"]
            if i == 43:
                original["slots"][body["index"]].update(
                    dish_id=body["dish_id"], plannedCost=dish(body["dish_id"])["price"]
                )
            assert plan == original
        if i != 42:
            episode = pick("preference_episodes")
            assert episode["uid"] == owner and episode["source"] == plan["id"]
            if i == 43:
                assert (episode["kind"], episode["detail"]) == (
                    "meal substituted",
                    dish(body["dish_id"])["name"],
                )
            else:
                assert (episode["kind"], episode["detail"]) == (
                    "plan created",
                    str(plan["days"]) + "-day meal plan",
                )
        notes.append("all slot dates, prices, budget, immutable meals, episode and plan link")
    if i in (41, 54):
        deleted = pick("meal_plans" if i == 41 else "menu_drafts", True)
        assert deleted["uid"] == owner and deleted["id"] == path[-1]
        if i == 54:
            assert pick("menu_review_publications", True) == dict(
                id=deleted["id"], revision=deleted["revision"]
            )
        notes.append("selected record and dependent publication removal")
    if i == 44:
        assert answer == dict(id=path[-2])
        quote = pick("planned_cart_quotes")
        line = pick("cart")
        assert quote == dict(
            uid=owner,
            cart_version=account["version"],
            promised_total=dish(line["did"])["price"] * line["qty"],
        )
        assert pick("planned_cart_origins") == dict(
            uid=owner, plan_id=answer["id"], slot=body["index"], did=line["did"], quantity=line["qty"]
        )
        notes.append("original slot, promise, quantity and new cart version")
    if i == 45:
        notice = pick("reminder_notices")
        unchanged("reminder_notices", "seen_at")
        assert (
            notice["reminder"] == path[-2] and notice["due"] == body["due"] and notice["uid"] == owner
        )
        assert (
            notice["seen_at"] >= notice["created"] and pick("reminder_notices", True)["seen_at"] is None
        )
        notes.append("notice occurrence and read timestamp")
    if i == 46:
        assert (
            pick("reminder_settings")["uid"] == owner
            and load(pick("reminder_settings")["body"]) == body
        )
        notes.append("notification enablement and quiet hours")
    if i in (47, 48):
        reminder, basket = pick("draft_reminders"), pick("reminder_baskets")
        assert (
            reminder["id"] == basket["id"]
            and reminder["uid"] == owner
            and reminder["status"] == "active"
        )
        assert load(basket["body"]) == [dict(dish_id=reminder["did"], quantity=reminder["quantity"])]
        assert basket["cadence"] == reminder["due"]
        if i == 47:
            assert (
                answer == dict(id=reminder["id"])
                and reminder["due"] == body["due"]
                and reminder["quantity"] == body.get("quantity", 1)
            )
        else:
            unchanged("draft_reminders", "due")
            unchanged("reminder_baskets", "cadence")
            assert answer == dict(ok=True, staged=False) and path[-1] == reminder["id"]
            assert (
                reminder["due"]
                == pick("draft_reminders", True)["due"]
                + (1 if reminder["repeat"] == "daily" else 7) * 86400000
            )
        notes.append("cadence, occurrence, basket, no unsolicited notice, cart or order")
    if i == 49:
        assert answer == body
        notes.append("period and target amount")
    if i in (50, 51, 62, 63):
        member = pick("group_members")
        assert member["removed"] == 0
        if i in (50, 62):
            group = pick("shared_groups")
            assert group["id"] == receipt["gid"] == member["gid"]
            assert (
                group["order_id"] is None
                and group["created"] + 86400000 == receipt["expires"] == group["expires"]
            )
            assert receipt["input"] == digest(
                encode({"restaurant_id": body["restaurant_id"], "budget": body["budget"]})
            )
            assert re.fullmatch("[a-f0-9]{64}", group["invitation"])
        else:
            assert answer == dict(group=member["gid"])
            assert member["gid"] == scalar(
                "SELECT id FROM prior.shared_groups WHERE invitation=?", digest(body["key"])
            )
        notes.append("group, invitation digest, active participant and budget")
    if i == 52:
        assert pick("group_lines")["gid"] == path[-1] and body["action"] == "line"
        notes.append("line owner and membership scope")
    if i == 53:
        unchanged("shared_groups", "state")
        assert answer == dict(id=path[-2]) and pick("cart", True)["uid"] == owner
        notes.append("staged group reopened, correct host cart removed")
    if i == 56:
        draft = pick("menu_drafts")
        unchanged("menu_drafts", "review", "reviewed_at", "revision")
        assert answer == dict(id=path[-1]) and draft["id"] == path[-1]
        assert load(draft["review"]) == body["rows"] and draft["reviewed_at"] >= draft["created"]
        notes.append("review transcript, immutable source, owner and revision")
    assert len(notes) > 2, i
    return report
