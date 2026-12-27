"""A separate Inspector shopper for the exported package and each storage cutover.

No application code, direct DB writes or developer auth shortcuts. The state
file is a private temporary handoff and must never be included in evidence.
"""

from datetime import date, timedelta
import json
import os
from pathlib import Path
import sys
from uuid import uuid4
from urllib.request import Request, urlopen

from inspector_contract import api, inspect, BASE, CORE, COMMERCE, PLANNING

phase = sys.argv[1]
assert phase in ("seed", "restart", "replacement", "restore")
path = Path(os.environ["PACKAGE_BUYER"])
ext = "?extensions=all"
profile = {"diet": "veg", "budget": 800, "allergens": ["peanut"], "city": "Bengaluru"}


def call(name, fields=None, key=None):
    return inspect(token, name, fields, ext, key)


def refused(who, name, fields, reason):
    body = {
        "jsonrpc": "2.0",
        "id": 11,
        "method": "tools/call",
        "params": {"name": name, "arguments": fields},
    }
    req = Request(
        BASE + "/mcp" + ext,
        json.dumps(body).encode(),
        headers={
            "authorization": "Bearer " + who,
            "content-type": "application/json",
            "accept": "application/json, text/event-stream",
        },
    )
    with urlopen(req, timeout=20) as response:
        result = json.load(response)["result"]
    assert result["isError"] and result["structuredContent"]["error"]["code"] == reason
    assert set(result["structuredContent"]) == {"error"}


if phase == "seed":
    login = {"email": str(uuid4()) + "@example.invalid", "password": str(uuid4())}
    token = api("register", {**login, "profile": profile})["token"]
    guest = api("eval/token", profile)["token"]
    inventory = inspect(token, extensions=ext)["tools"]
    assert {t["name"] for t in inventory} == CORE | COMMERCE | PLANNING
    assert {t["name"] for t in inspect(token)["tools"]} == CORE
    assert all(t.get("inputSchema") and t.get("outputSchema") for t in inventory)
    preferences = call("get_user_preferences")
    assert all(preferences[k] == v for k, v in profile.items())
    pick = call("get_recommendations", {"limit": 1})["picks"][0]["dish"]
    assert pick["veg_type"] == "veg" and "peanut" not in pick["allergens"] and pick["price"] <= 800
    plan = call(
        "generate_meal_plan",
        {
            "name": "Release lunch",
            "start": str(date.today() + timedelta(days=2)),
            "meals": ["Lunch"],
            "days": 1,
            "budget": 800,
        },
        str(uuid4()),
    )
    assert plan["total"] <= 800 and len(plan["slots"]) == 1
    line = {"dish_id": pick["id"]}
    key = str(uuid4())
    for _ in range(2):
        assert call("add_to_cart", line, key)["items"][0]["quantity"] == 1
    refused(token, "place_order", {"confirmation_id": str(uuid4())}, "INVALID_CONFIRMATION")
    preview = call("preview_order", {}, str(uuid4()))
    ticket = {"confirmation_id": preview["confirmation_id"]}
    assert not preview["requires_renewal"]
    assert [(x["id"], x["quantity"]) for x in preview["items"]] == [(pick["id"], 1)]
    assert preview["total"] == pick["price"] and not api("orders", token=token)
    # Verify isolation while both baskets are non-empty so consent is checked.
    inspect(guest, "add_to_cart", line, ext, str(uuid4()))
    refused(guest, "place_order", ticket, "INVALID_CONFIRMATION")
    assert not api("orders", token=guest) and not api("orders", token=token)
    print("PASS synthetic shopper approves the verified one-line preview after two denials")
    key = str(uuid4())
    order = call("place_order", ticket, key)
    assert order["total"] == preview["total"]
    assert call("place_order", ticket, key)["order_id"] == order["order_id"]
    refused(guest, "get_order_receipt", {"order_id": order["order_id"]}, "NOT_FOUND")
    state = {
        "credentials": login,
        "order": order["order_id"],
        "plan": plan["id"],
        "dish": pick["id"],
        "total": preview["total"],
    }
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as f:
        json.dump(state, f)
else:
    state = json.loads(path.read_text())
    token = api("login", state["credentials"])["token"]

[receipt] = call("get_order_history")["orders"]
assert receipt["order_id"] == state["order"] and receipt["total"] == state["total"]
assert [(x["id"], x["quantity"]) for x in receipt["items"]] == [(state["dish"], 1)]
assert api("orders", token=token)[0]["order_id"] == state["order"]
assert [p["id"] for p in api("plans", token=token)] == [state["plan"]]
assert not call("view_cart")["items"]
print("PASS Inspector package", phase, "one matching order, saved plan, cleared cart")
