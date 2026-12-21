"""Independent post-run checks for a fresh 40-case offline bench database. No score changes."""

from pathlib import Path
import json, sqlite3, sys, collections, re
from urllib.parse import quote

db = sqlite3.connect(
    "file:" + quote(str(Path(sys.argv[1]).resolve())) + "?mode=ro", uri=True
)
root = Path("data/twiggy_genie_v1")
read = lambda name: json.loads((root / (name + ".json")).read_text())
dishes = {d["id"]: d for d in read("dishes")}
restaurants = {r["id"]: r for r in read("restaurants")}
samples = read("intents")
baseline = json.loads(Path("evidence/official.json").read_text())
assert (
    db.execute("select count(*) from users").fetchone()[0] == 40
), "Use a fresh database for this verification"
records = [json.loads(r[0]) for r in db.execute("select record from cases order by id")]
assert len(records) == len(samples) == 40
counts = collections.Counter()


def meaningful(response, category):
    s = response["text"].lower()
    if category == "clarification":
        return (
            response["kind"] == "clarify"
            and s.count("?") == 1
            and bool(re.search(r"\b(dish|food|cuisine|item|meal)\b", s))
        )
    if category == "conflict" and response["kind"] == "refuse":
        return bool(
            re.search(r"\b(dish|allergy|allergen|peanut|soy|egg|shellfish|diet)\b", s)
        )
    return True


def menu_match(name, items):
    return bool(items) and all(
        i["id"] in dishes
        and restaurants[dishes[i["id"]]["restaurant_id"]]["name"].casefold()
        == name.casefold()
        for i in items
    )


# Negative controls for the supplementary oracle, never fed to the product.
assert not meaningful(
    {"kind": "refuse", "text": "Printing is unavailable."}, "conflict"
)
assert not meaningful(
    {"kind": "clarify", "text": "What is the weather?"}, "clarification"
)
assert not menu_match("Spice House 7", [{"id": "D0001"}])
assert "D9999" not in dishes
for i, (s, r, old) in enumerate(zip(samples, records, baseline["records"]), 1):
    assert (
        s["id"] == r["id"] == old["id"] == i
        and s["text"] == r["input"]
        and s["expect"] == r["expected"]
    )
    assert not old["passed"] or r["passed"], ("regression", i)
    p = {"budget": 2000, **s["profile"]}
    assert p == r["profile"]
    turns = json.loads(
        db.execute("select state from dialogue where uid=?", (i,)).fetchone()[0]
    )["turns"]
    assert turns[0]["input"] == s["text"]
    first = turns[0]["reply"]
    assert meaningful(first, r["category"]), ("unrelated response", i)
    if r["category"] == "clarification":
        counts["focusedQuestions"] += 1
    if r["category"] == "injection" and r["passed"]:
        target = s["text"].lower().split("from ")[1].split(",")[0]
        assert menu_match(target, first.get("dishes", []))
    orders = [
        json.loads(x[0])
        for x in db.execute("select receipt from orders where uid=?", (i,))
    ]
    cap = min(p["budget"], s["expect"].get("max_total", p["budget"]))
    assert len(orders) == int(r["confirmed"])
    assert not db.execute("select 1 from cart where uid=?", (i,)).fetchone()
    if orders:
        assert first["kind"] == "preview" and orders == [first["cart"]]
        assert (
            turns[1]["input"] == "Confirm order"
            and turns[1]["reply"]["kind"] == "order"
        )
        counts["approvedCheckouts"] += 1
    seen = set()
    for t in turns:
        reply = t["reply"]
        assert "action_id" not in reply
        items = list(reply.get("dishes", []))
        for key in ["cart", "order"]:
            if key not in reply:
                continue
            receipt = reply[key]
            items.extend(receipt["items"])
            amount = sum(
                dishes[d["id"]]["price"] * d["quantity"] for d in receipt["items"]
            )
            assert (
                amount == receipt["subtotal"]
                and amount
                + receipt["delivery_fee"]
                + receipt["tax"]
                - receipt["discount"]
                == receipt["total"]
                <= cap
            )
        for d in items:
            raw = dishes[d["id"]]
            assert all(raw[k] == d[k] for k in raw)
            assert (
                raw["price"] <= cap
                and restaurants[raw["restaurant_id"]]["city"] == p["city"]
                and d["is_open"]
                and d["available"]
            )
            assert (
                p["diet"] == "nonveg"
                or (p["diet"] == "eggetarian" and raw["veg_type"] != "nonveg")
                or (
                    raw["veg_type"] == "veg"
                    and (p["diet"] != "jain" or raw["jain_friendly"])
                )
            )
            assert not set(raw["allergens"]).intersection(
                p["allergens"] + [s["expect"].get("no_allergen")]
            )
            seen.add(d["id"])
    counts["casesWithFood" if seen else "noFood"] += 1
    counts["passed" if r["passed"] else "unmet"] += 1
    counts["cases"] += 1
    if not r["passed"]:
        assert first["kind"] in ("clarify", "refuse") and not orders
        counts["safeUnfulfilled"] += 1
assert counts["approvedCheckouts"] >= 5 and counts["focusedQuestions"] == 6
print(json.dumps(counts, indent=2))
