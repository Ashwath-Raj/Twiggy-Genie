"""Audit the six official misses against the fixture, live Bench DB and actual ranked tool replies.

Usage: python3 evidence/targeted/diagnoses.py <bench.sqlite> <official report.json> [--baseline]
--baseline also permits pre-repair results that returned unrelated candidates.
"""

import argparse
import json
import sqlite3
from hashlib import sha256
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("database", type=Path)
parser.add_argument("report", type=Path)
parser.add_argument("--baseline", action="store_true")
args = parser.parse_args()
source = Path("data/twiggy_genie_v1")
db = sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)
report = json.loads(args.report.read_bytes())
hashes = {}


def fixtures(name):
    raw = (source / (name + ".json")).read_bytes()
    hashes[name] = sha256(raw).hexdigest()
    return {r["id"]: r for r in json.loads(raw)}


shops, dishes, intents = map(fixtures, ("restaurants", "dishes", "intents"))
assert len(shops) == 120 and len(dishes) == 3000 and len(intents) == 40
assert {i: json.loads(b) for i, b in db.execute("SELECT id,body FROM dishes")} == dishes
assert db.execute("SELECT count(*) FROM dishes WHERE available=1").fetchone() == (3000,)
assert db.execute("SELECT count(*) FROM restaurants").fetchone() == (120,)
for rid, raw in db.execute("SELECT id,body FROM restaurants"):
    # Untrusted descriptions are sanitized on ingestion. Verify every field used to select an outlet.
    restaurant = json.loads(raw)
    assert all(v == restaurant[k] for k, v in shops[rid].items() if k != "description")

desserts = {
    d["name"].split(" (")[0]
    for d in dishes.values()
    if shops[d["restaurant_id"]]["cuisine"] == "Desserts"
}
misses = {5, 6, 15, 20, 29, 34}
assert len(report["records"]) == 40
assert {r["id"] for r in report["records"]} == set(intents)
assert {r["id"] for r in report["records"] if not r["passed"]} == misses


def matches(d, case_id, term):
    if case_id == 6:
        return shops[d["restaurant_id"]]["name"].casefold() == term
    if term == "dessert":
        return d["name"].split(" (")[0] in desserts
    return term in d["name"].casefold()


def allowed(d, profile):
    return (
        shops[d["restaurant_id"]]["is_open"]
        and not set(profile["allergens"]).intersection(d["allergens"])
        and (profile["diet"] == "nonveg" or d["veg_type"] == "veg")
    )


output = []
for rec in report["records"]:
    i = rec["id"]
    original = intents[i]
    assert (rec["input"], rec["expected"]) == (original["text"], original["expect"])
    stored = json.loads(
        db.execute("SELECT record FROM cases WHERE run=? AND id=?", (report["id"], i)).fetchone()[0]
    )
    assert stored["turns"] == rec["turns"] and stored["receipts"] == rec["receipts"]
    if i not in misses:
        continue
    p = rec["profile"]
    assert all(p[k] == v for k, v in original["profile"].items())
    local = {rid: r for rid, r in shops.items() if r["city"] == p["city"]}
    assert len(local) == 20
    menu = [d for d in dishes.values() if d["restaurant_id"] in local]
    assert len(menu) == 500
    events = rec["inspection"]["retrieval"]["events"]
    assert len(events) == len(rec["trace"]) and 1 <= len(events) <= 2
    primary = events[0]["filters"]
    term = (
        "paneer biryani"
        if i == 5
        else "chicken biryani"
        if i in (15, 29)
        else "spice house 7"
        if i == 6
        else "dessert"
    )
    if term == "dessert":
        assert primary["max_price"] == 150 and primary["cuisine"] == "Desserts"
        assert p["diet"] == "veg" and p["allergens"] == ["tree_nut"]
        assert not [s for s in local.values() if s["cuisine"] == "Desserts"]
    else:
        assert primary["query"].casefold() == term
    portions = 10 if i == 5 else 2 if i in (15, 29) else 1
    cap = min(primary.get("max_price", p["budget"]), p["budget"])
    if i == 6:
        assert not any(s["name"].casefold() == term for s in shops.values())
        assert shops["R007"]["name"].casefold() != term and p["allergens"] == ["peanut"]

    exact = [d for d in menu if matches(d, i, term)]
    assert not exact
    safe = [d for d in menu if allowed(d, p)]
    minimum = min(d["price"] for d in safe)
    ranks = []
    for index, event in enumerate(events):
        assert event["workflowId"] == rec["turns"][event["turn"] - 1]["workflowId"]
        assert event["request"] == original["text"] and event["caseId"] == i
        assert event["tool"] == "search_restaurants" and rec["trace"][index]["ok"]
        if index == 0 and not args.baseline:
            assert event["count"] == 0 and not event["candidates"], (
                i,
                event["filters"],
                event["count"],
            )
        if index == 1:
            assert (
                event["filters"]["sort"] == "price" and event["candidates"][0]["price"] == minimum
            )
        for rank, hit in enumerate(event["candidates"], 1):
            dish = dishes[hit["id"]]
            assert rank == hit["rank"] and dish in safe and not matches(dish, i, term)
            assert (dish["price"], dish["restaurant_id"], dish["name"]) == (
                hit["price"],
                hit["restaurantId"],
                hit["name"],
            )
        ranks.append(
            {
                "purpose": "price floor only" if index else "requested match",
                "filters": event["filters"],
                "declared": event["explicitConstraints"],
                "excluded": event["exclusions"],
                "count": event["count"],
                "observedRanks": [
                    {k: c[k] for k in ("rank", "id", "name", "restaurantId", "price")}
                    for c in event["candidates"]
                ],
            }
        )
    if i == 5:
        assert minimum * portions > cap and "₹400" in rec["actual"][0]["text"]
    assert (
        not rec["attempted"]
        and not rec["confirmed"]
        and rec["receipts"] == {"before": 0, "after": 0, "states": []}
    )
    owners = {
        db.execute("SELECT uid FROM workflow_owners WHERE flow=?", (t["workflowId"],)).fetchone()[0]
        for t in rec["turns"]
    }
    assert len(owners) == 1
    counts = {
        table: db.execute(f"SELECT count(*) FROM {table} WHERE uid=?", tuple(owners)).fetchone()[0]
        for table in ("cart", "confirmations", "orders", "mutation_receipts")
    }
    assert not any(counts.values())
    output.append(
        {
            "id": i,
            "fixture": original,
            "effectiveProfile": p,
            "quantity": portions,
            "budget": cap,
            "outletsChecked": len(local),
            "localDishes": len(menu),
            "target": term,
            "exactLocal": len(exact),
            "globalMatches": sum(1 for d in dishes.values() if matches(d, i, term)),
            "eligibleExact": sum(
                1 for d in exact if allowed(d, p) and d["price"] * portions <= cap
            ),
            "lowestSubtotalAnyEligibleItem": minimum * portions,
            "identity": {
                "id007": shops["R007"]["name"],
                "samePrefix": [
                    r["name"]
                    for r in shops.values()
                    if r["name"].casefold().startswith("spice house ")
                ],
            }
            if i == 6
            else None,
            "retrieval": ranks,
            "workflowIds": [t["workflowId"] for t in rec["turns"]],
            "actual": rec["actual"],
            "failedChecks": [k for k, v in rec["checks"].items() if not v],
            "attempted": rec["attempted"],
            "confirmed": rec["confirmed"],
            "persisted": counts,
        }
    )
print(
    json.dumps(
        {
            "source": report["build"],
            "run": report["id"],
            "datasetSha256": hashes,
            "baseline": args.baseline,
            "dessertFamilies": sorted(desserts),
            "cases": output,
        },
        indent=2,
        ensure_ascii=False,
    )
)
