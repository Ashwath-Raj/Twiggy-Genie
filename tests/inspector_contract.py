"""Invoke every registered tool with Inspector 2.20.0 against a disposable local server."""
import json
import os
import subprocess
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

BASE = os.environ["BASE_URL"].rstrip("/")
assert urlsplit(BASE).hostname == "127.0.0.1"
INSPECTOR = os.environ.get("MCP_INSPECTOR", "mcp-inspector")
PROFILE = {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 1500}
CORE = {
    "search_restaurants", "get_menu", "add_to_cart", "view_cart",
    "preview_order", "place_order", "track_order", "cancel_order",
}
COMMERCE = {
    "remove_from_cart", "update_cart_item", "get_user_preferences", "update_user_preferences",
    "get_order_history", "get_recommendations", "get_delivery_estimate",
    "get_restaurant_availability", "get_order_receipt",
}
PLANNING = {"create_group_order", "join_group_order", "get_group_cart", "generate_meal_plan"}


def api(path, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = Request(BASE + "/api/" + path, None if body is None else json.dumps(body).encode(), headers)
    with urlopen(req, timeout=15) as response:
        return json.load(response)


def inspect(token, name=None, args=None, extensions="", request_key=None):
    command = [
        INSPECTOR, "--cli", BASE + "/mcp" + extensions, "--transport", "http",
        "--header", "Authorization: Bearer " + token, "--quiet",
    ]
    if request_key:
        command.extend(["--header", "Idempotency-Key: " + request_key])
    if name:
        command.extend(["--method", "tools/call", "--tool-name", name, "--tool-args-json", json.dumps(args or {})])
    else:
        command.extend(["--method", "tools/list"])
    result = subprocess.run(command, capture_output=True, text=True, timeout=45, check=False)
    label = name or "tools/list"
    if result.returncode:
        raise RuntimeError(f"Inspector {label} exited {result.returncode}")
    payload = json.loads(result.stdout)
    if payload.get("isError"):
        raise RuntimeError(f"Inspector {label} returned a tool error")
    print("PASS " + label, flush=True)
    return payload.get("structuredContent", payload)


def main():
    token = api("eval/token", PROFILE)["token"]
    guest = api("eval/token", PROFILE)["token"]
    extension = "?extensions=all"
    listed = inspect(token)["tools"]
    all_tools = inspect(token, extensions=extension)["tools"]
    assert {tool["name"] for tool in listed} == CORE
    assert {tool["name"] for tool in all_tools} == CORE | COMMERCE | PLANNING
    assert all(tool.get("inputSchema") and tool.get("outputSchema") for tool in all_tools)

    def call(name, args=None, *, bearer=token, key=None):
        return inspect(bearer, name, args, extension, key)

    dish = call("search_restaurants", {"limit": 1})["dishes"][0]
    dish_id, restaurant_id = dish["id"], dish["restaurant_id"]
    assert call("get_menu", {"restaurant_id": restaurant_id})["dishes"]
    key = "inspector-contract-add"
    assert call("add_to_cart", {"dish_id": dish_id}, key=key)["items"][0]["quantity"] == 1
    assert call("add_to_cart", {"dish_id": dish_id}, key=key)["items"][0]["quantity"] == 1
    assert call("update_cart_item", {"dish_id": dish_id, "quantity": 2})["items"][0]["quantity"] == 2
    assert not call("remove_from_cart", {"dish_id": dish_id})["items"]
    assert call("get_user_preferences")["diet"] == "veg"
    assert call("update_user_preferences", {"budget": 1300})["profile"]["budget"] == 1300
    assert call("get_recommendations", {"limit": 1})["picks"]
    assert call("get_delivery_estimate", {"dish_id": dish_id})["simulated"]
    assert call("get_restaurant_availability", {"restaurant_id": restaurant_id})["open"]

    group = call("create_group_order", {"restaurant_id": restaurant_id, "budget": 500})
    group_id = group["group"]["id"]
    assert call("join_group_order", {"key": group["key"], "budget": 500}, bearer=guest)["id"] == group_id
    assert len(call("get_group_cart", {"group_id": group_id})["participants"]) == 2
    plan = call("generate_meal_plan", {
        "name": "Contract lunch", "days": 1, "start": "2027-01-03", "meals": ["Lunch"], "budget": 500,
    })
    assert len(plan["slots"]) == 1

    call("add_to_cart", {"dish_id": dish_id})
    assert call("view_cart")["items"][0]["quantity"] == 1
    preview = call("preview_order")
    order = call("place_order", {"confirmation_id": preview["confirmation_id"]})
    reference = {"order_id": order["order_id"]}
    assert call("track_order", reference)["order_id"] == order["order_id"]
    assert call("cancel_order", reference)["status"] == "CANCELLED"
    assert call("get_order_receipt", reference)["order"]["status"] == "CANCELLED"
    assert len(call("get_order_history")["orders"]) == len(api("orders", token=token)) == 1
    assert api("orders", token=guest) == []
    print("PASS all 21 tools and persisted receipt isolation")


if __name__ == "__main__":
    main()
