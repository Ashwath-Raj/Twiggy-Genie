"""Run against a fresh isolated loopback build, with Python jsonschema installed.
Requires BASE_URL and the path of the fixture DB. Outputs only dispositions.
"""
import sys
import base64
import hashlib
import os
import json
import sqlite3
from uuid import uuid4
from pathlib import Path
from urllib.request import Request, urlopen
from jsonschema import validate, ValidationError

sys.path.insert(0, str(Path('tests').resolve()))
from inspector_contract import api, BASE, CORE, COMMERCE, PLANNING, PROFILE

db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+"?mode=ro", uri=True)
assert not db.execute("SELECT COUNT(*) FROM users").fetchone()[0], "use an empty synthetic instance"
a, b, stranger = [api("eval/token", PROFILE)["token"] for _ in range(3)]


def rpc(who, method, params, key=None):
    headers = {"Authorization":"Bearer "+who, "Content-Type":"application/json","Accept":"application/json, text/event-stream"}
    if key:
        headers["Idempotency-Key"] = key
    payload = {"jsonrpc":"2.0", "id":2, "method":method, "params":params}
    req = Request(BASE+"/mcp?extensions=all", json.dumps(payload).encode(), headers)
    with urlopen(req,timeout=45) as response:
        message = json.load(response)
    assert message["id"] == 2 and message["jsonrpc"] == "2.0"
    return message["result"]


tools = {t["name"]: t for t in rpc(a,"tools/list",{})["tools"]}
assert set(tools) == CORE | COMMERCE | PLANNING
assert rpc(b,"tools/list",{})["tools"] == list(tools.values())
for name, descriptor in tools.items():
    assert descriptor["description"].strip()
    print("DESCRIPTION",name,descriptor["description"])
passed = set()


def call(name,args=None,who=a,retry=False,blocked=False):
    schema=tools[name]
    params={"name":name,"arguments":args or {}}
    key=str(uuid4()) if retry else None
    validate(params["arguments"],schema["inputSchema"])
    if os.environ.get("FAULT_TEST")=="yes" and name not in passed and not blocked:
        payload={"jsonrpc":"2.0","id":3,"method":"tools/call","params":params}
        req=Request("http://127.0.0.1:3989/mcp?extensions=all",json.dumps(payload).encode(),
                    {"Authorization":"Bearer "+who,"Content-Type":"application/json","Accept":"application/json, text/event-stream"})
        with urlopen(req,timeout=30) as response:
            error=json.load(response)["result"]
        assert error["isError"] and "Output validation error" in error["content"][0]["text"]
        assert "structuredContent" not in error
        print("PASS SDK rejected malformed service output", name)
    result=rpc(who,"tools/call",params,key)
    value=result["structuredContent"]
    assert json.loads(result["content"][0]["text"])==value
    assert bool(result.get("isError"))==blocked,name
    if blocked:
        validate(value,schema["outputSchema"])
        assert set(value)=={"error"} and value["error"]["code"]!="INTERNAL"
        print("PASS denial", name,value["error"]["code"])
        return
    if os.environ.get("FAULT_TEST")=="yes" and os.environ.get("FAULT_FIXTURE"):
        sys.path.insert(0, str(Path("evidence/targeted").resolve()))
        from output_faults import challenge
        challenge(who, params, value, schema["outputSchema"])
    output=schema["outputSchema"]
    try:
        validate(value,output)
    except ValidationError as exc:
        raise AssertionError((name, list(exc.path),exc.validator)) from None
    mandatory=next(arm["required"] for arm in output["oneOf"] if arm["required"]!=["error"])
    assert mandatory and set(mandatory).issubset(value)
    negative=[[],{},dict(value,error={"code":"BAD","message":"ambiguous"}),{"error":{"code":123}}]
    for field in mandatory:
        negative.append({k:v for k,v in value.items() if k!=field})
        # Boolean is never a JSON Schema number, object, string or array.
        negative.append(dict(value, **{field: {} if isinstance(value[field],bool) else True}))
    for index, invalid in enumerate(negative):
        try:
            validate(invalid,output)
        except ValidationError:
            continue
        raise AssertionError((name,"invalid output accepted",index))
    if retry:
        repeated=rpc(who,"tools/call",params,key)
        assert not repeated.get("isError"),name
        saved=repeated["structuredContent"]
        validate(saved,schema["outputSchema"])
        if name=="create_group_order":
            assert saved["group"]["id"]==value["group"]["id"] and "key" not in saved
        elif name=="generate_meal_plan":
            assert saved["id"]==value["id"]
        elif name in ("place_order","cancel_order"):
            assert saved["order_id"]==value["order_id"]
        elif name in ("update_cart_item","add_to_cart","remove_from_cart"):
            assert saved["items"]==value["items"]
        elif name=="join_group_order":
            assert saved["id"]==value["id"]
        else:
            assert saved["profile"]==value["profile"]
    passed.add(name)
    print("PASS",name,"input/output schema, JSON text parity, malformed outputs rejected",len(negative),"keyed replay" if retry else "read or consent")
    return value


dish=call("search_restaurants",{"limit":1})["dishes"][0]
rid={"restaurant_id":dish["restaurant_id"]}
did={"dish_id":dish["id"]}
assert call("get_menu",rid)["restaurant"]["id"]==rid["restaurant_id"]
assert call("get_restaurant_availability",rid)["delivers_to_city"]
assert call("get_delivery_estimate",did)["simulated"]
assert call("get_recommendations",{"limit":1})["picks"]
call("add_to_cart",{"dish_id":"D0002"},blocked=True)
assert not call("view_cart")["items"]
assert call("add_to_cart",did,retry=True)["items"][0]["quantity"]==1
assert not call("view_cart",who=b)["items"]
other=next(d for d in call("search_restaurants",{"limit":100})["dishes"] if d["restaurant_id"]!=rid["restaurant_id"])
call("add_to_cart",{"dish_id":other["id"]},blocked=True)
assert len(api("cart",token=a)["items"])==1
call("update_cart_item",{**did,"quantity":2},retry=True)
assert api("cart",token=a)["items"][0]["quantity"]==2
call("remove_from_cart",did,retry=True)
assert not api("cart",token=a)["items"]
call("update_user_preferences",{"budget":1300},retry=True)
assert call("get_user_preferences")["budget"]==1300
assert call("get_user_preferences",who=b)["budget"]==PROFILE["budget"]
g=call("create_group_order",{**rid,"budget":500},retry=True)
group={"group_id":g["group"]["id"]}
call("get_group_cart",group,stranger,blocked=True)
call("join_group_order",{"key":g["key"],"budget":500},b,retry=True)
assert len(call("get_group_cart",group)["participants"])==2
call("generate_meal_plan",{"name":"Qualify","days":1,"start":"2027-01-03","meals":["Lunch"],"budget":500},retry=True)
assert len(api("plans",token=a))==1 and not api("plans",token=b)
call("add_to_cart",did)
issued=set()
for _ in range(12):
    preview=call("preview_order")
    fresh=preview["confirmation_id"]
    assert fresh not in issued and len(base64.urlsafe_b64decode(fresh+"="))==32
    digest,expires,created=db.execute("SELECT hash,expires,issued FROM confirmations").fetchone()
    assert hashlib.sha256(fresh.encode()).hexdigest()==digest and expires-created==300000
    assert db.execute("SELECT COUNT(*) FROM confirmations").fetchone()==(1,)
    issued.add(fresh)
print("PASS 12 distinct 32-byte preview IDs, sole active digest with five-minute expiry")
ticket={"confirmation_id":preview["confirmation_id"]}
call("place_order",ticket,b,blocked=True)
assert not api("orders",token=a)
placed=call("place_order",ticket,retry=True)
ref={"order_id":placed["order_id"]}
call("place_order",ticket,blocked=True)
assert call("track_order",ref)["total"]==preview["total"]
for name in ("track_order","cancel_order","get_order_receipt"):
    call(name,ref,b,blocked=True)
call("cancel_order",ref,retry=True)
assert call("get_order_receipt",ref)["order"]["status"]=="CANCELLED"
assert len(call("get_order_history")["orders"])==1
assert not call("get_order_history",who=b)["orders"]
assert db.execute("SELECT confirmation FROM orders").fetchone()==(digest,)
assert db.execute("SELECT COUNT(*) FROM confirmations").fetchone()==(0,)
assert db.execute("SELECT status FROM order_audit WHERE oid=? ORDER BY seq",(placed["order_id"],)).fetchall()==[("PLACED",),("CANCELLED",)]
print("PASS consumed preview digest linked to single stored order and two audit states")
assert db.execute("SELECT status FROM orders").fetchall()==[("CANCELLED",)]
assert db.execute("SELECT COUNT(*) FROM meal_plans").fetchone()==(1,)
assert db.execute("SELECT COUNT(*) FROM cart").fetchone()==(0,)
assert passed==set(tools)
print("PASS 21 output contracts, nine keyed writes, separate consent, persisted cancelled receipt, single plan and empty cart")
