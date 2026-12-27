"""Re-submit independently corrupted live results to the SDK in a disposable peer.
No production handler is called on the fault path. Never print account contents.
"""

import json
import os
from copy import deepcopy
from pathlib import Path
from urllib.request import Request, urlopen

seen = set()


def challenge(who, params, value, schema):
    fixture = Path(os.environ["FAULT_FIXTURE"])
    name = params["name"]
    if name in seen:
        return
    variants = {
        "extra": dict(value, unexpected=True),
        "mixed": dict(value, error={"message": "Denied", "code": "X"}),
    }
    # Challenge every required success field through the real transport.
    # String-only sampling would miss numeric-only structures such as ETA.
    (required,) = [arm["required"] for arm in schema["oneOf"] if arm["required"] != ["error"]]
    assert required and set(required) <= value.keys()
    for field in required:
        variants["missing." + field] = {k: v for k, v in value.items() if k != field}
        wrong = {} if isinstance(value[field], bool) else True
        variants["type." + field] = {**value, field: wrong}

    def visit(item, path):
        def replace(label, new, remove=False):
            if label in variants or not path:
                return
            updated = deepcopy(value)
            dest = updated
            for key in path[:-1]:
                dest = dest[key]
            if remove:
                del dest[path[-1]]
            else:
                dest[path[-1]] = new
            variants[label] = updated

        if isinstance(item, dict):
            if path:
                replace("nested-extra", dict(item, unexpected=True))
                replace("nested-structure", [])
            for key, child in item.items():
                visit(child, path + [key])
        elif isinstance(item, list):
            replace("array", {"length": len(item)})
            if item:
                visit(item[0], path + [0])
        elif isinstance(item, bool):
            replace("type", "false")
        elif isinstance(item, (float, int)):
            replace("type", str(item))
            if path[-1] in (
                "price",
                "total",
                "quantity",
                "budget",
                "minutes",
                "count",
                "id",
                "rating",
                "eta",
                "version",
                "earliest",
            ):
                replace("range", -1)
            if path[-1] == "total":
                replace("totals", item + 1)
        elif isinstance(item, str):
            replace("oversize", "X" * 4097)
            if path[-1] in (
                "city",
                "diet",
                "state",
                "status",
                "meal",
                "veg_type",
                "status_basis",
                "destinationBasis",
            ):
                replace("enum", "not_an_enum")
            if len(path) > 1 and path[-1] in (
                "id",
                "dish_id",
                "order_id",
                "status_basis",
                "city",
                "code",
                "name",
                "date",
            ):
                replace("nested-missing", None, True)

    visit(value, [])

    # These retain field types and normal ranges. Only independent consistency
    # checks can catch a misattributed dish, changed policy or invented estimate.
    def corrupt(label, *path, change):
        updated = deepcopy(value)
        dest = updated
        for key in path[:-1]:
            dest = dest[key]
        dest[path[-1]] = change(dest[path[-1]])
        variants[label] = updated

    def increment(n):
        return n + 1

    if "dishes" in value:
        corrupt("match-count", "count", change=increment)
        corrupt("restaurant-link", "dishes", 0, "restaurant", change=lambda _: "Other venue")
        corrupt("dish-time", "dishes", 0, "etaDetail", "minutes", change=increment)
        if "restaurant" in value:
            corrupt("menu-identity", "restaurant", "id", change=lambda _: "R999")
    if "window" in value:
        corrupt("eta-window", "window", "earliest", change=lambda _: value["minutes"] + 1)
        corrupt("eta-components", "travelMinutes", change=increment)
    if "delivers_to_city" in value:
        corrupt("hours", "hours", change=lambda _: "99:99-78:77")
    if "items" in value:
        corrupt("cart-time", "eta", change=increment)
    if "limits" in value and ("order_id" in value or "confirmation_id" in value):
        corrupt("exceeds-limit", "limits", "budget", change=lambda _: value["total"] - 1)
        corrupt("unresolved", "limits", "unresolved", change=lambda _: True)
        corrupt("closed", "items", 0, "is_open", change=lambda _: False)
        variants["blocked"] = dict(value, blocked="Review required")
        variants["empty"] = dict(value, items=[], total=0, subtotal=0, eta=0)
        conflict = deepcopy(value)
        conflict["limits"]["allergens"] = ["egg"]
        conflict["items"][0]["allergens"] = ["egg"]
        variants["conflicting-allergen"] = conflict
    if "slots" in value:
        corrupt("schedule-length", "days", change=increment)
        corrupt("per-meal", "perMeal", change=increment)
        corrupt("slot-date", "slots", 0, "date", change=lambda _: "2029-05-06")
    if "picks" in value:
        corrupt("pick-budget", "context", "budget", change=lambda _: 1)
    if "events" in value:
        corrupt("first-event", "events", 0, "previous", change=lambda _: "PLACED")
        corrupt(
            "receipt-status",
            "order",
            "status",
            change=lambda s: "CANCELLED" if s != "CANCELLED" else "PLACED",
        )
    if value.get("orders"):
        corrupt("duplicate-receipt", "orders", change=lambda rows: rows + rows[:1])
    if "group" in value or "participants" in value:
        root = ["group"] if "group" in value else []
        corrupt("unknown-member", *root, "self", change=lambda _: 99999)
        corrupt("duplicate-member", *root, "participants", change=lambda rows: rows + rows[:1])
        corrupt("group-order", *root, "state", change=lambda _: "ordered")
    payload = json.dumps(
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": params}
    ).encode()
    try:
        for label, sample in variants.items():
            fixture.write_text(json.dumps(sample))
            req = Request(
                "http://127.0.0.1:3989/mcp?extensions=all",
                payload,
                {
                    "Authorization": "Bearer " + who,
                    "Content-Type": "application/json",
                    "Accept": "application/json, text/event-stream",
                },
            )
            with urlopen(req, timeout=15) as response:
                fault = json.load(response)["result"]
            assert fault.get("isError") and "structuredContent" not in fault, (name, label)
            assert "Output validation error" in fault["content"][0]["text"], (name, label)
    finally:
        fixture.unlink(missing_ok=True)
    seen.add(name)
    print("SDK_MUTATIONS", name, len(variants), *sorted(variants), flush=True)
