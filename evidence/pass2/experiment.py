"""Run from checkout. Only an ephemeral application DB receives experiment writes."""
from tempfile import TemporaryDirectory
import sqlite3
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import subprocess
import os
import json
from pathlib import Path
from uuid import uuid4

fixture = """
import {makeApp} from './server/app.ts'
import {seed} from './server/seed.ts'
import {run} from './server/db.ts'
import {evaluation,authenticate} from './server/auth.ts'
import {registerExperimentSuite} from './server/control-experiments.ts'
seed()
registerExperimentSuite('repeat-budget',['budget'])
const token=evaluation({city:'Bengaluru',diet:'veg',budget:1000,allergens:[]}).token
run('INSERT INTO platform_operators VALUES(?)',authenticate('Bearer '+token).uid)
const server=makeApp().listen(0,'127.0.0.1',()=>console.log(JSON.stringify({token,port:server.address().port})))
"""
child = None


def restart():
    global child, origin, auth
    if child:
        child.kill()
        assert child.wait()==-9
    child=subprocess.Popen(["node","--input-type=module","-e",fixture],env=env,stdout=subprocess.PIPE,text=True)
    connection=json.loads(child.stdout.readline())
    origin="http://127.0.0.1:"+str(connection["port"])+"/api/control"
    auth="Bearer "+connection["token"]


def api(path="",payload=None,status=200):
    headers={"authorization":auth,"content-type":"application/json","Idempotency-Key":str(uuid4())}
    try:
        with urlopen(Request(origin+path,None if payload is None else json.dumps(payload).encode(),headers),timeout=120) as r:
            assert r.status==status
            return json.load(r)
    except HTTPError as e:
        assert e.code==status and status==409
        assert json.load(e)["error"]["code"]=="REGRESSION"


with TemporaryDirectory() as tmp:
    env=dict(os.environ, DB_PATH=str(Path(tmp)/"experiment.sqlite"), QUIET="1")
    for key in ("OPENAI_API_KEY","GENIE_SECONDARY_API_KEY"):
        env.pop(key,None)
    try:
        restart()
        import hashlib
        profiles={p["id"]:p for p in api()["profiles"]}
        assert set(profiles)=={"classic","catalogue","assisted","translated","secondary"}
        assert {k for k,v in profiles.items() if v["available"]}=={"catalogue","classic"}
        schema="\0".join((Path('server')/name).read_text() for name in ("schema.ts","mcp.ts","commerce-mcp.ts","planning-mcp.ts","mcp-output.ts"))
        digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
        for key,profile in profiles.items():
            parts=profile["components"]
            assert parts["mcpSchema"]==digest(schema)
            assert parts["prompt"]==digest(profile["prompt"])
            assert "compatibility" in parts and len(parts["compatibility"])==64
            assert profile["model"] and profile["provider"]
        def changed(a,b):
            left=profiles[a]["components"]
            right=profiles[b]["components"]
            return {k for k in left if left[k]!=right[k]}
        assert changed("assisted","translated")=={"prompt","compatibility"}
        assert changed("secondary","translated")=={"provider","compatibility"}
        assert auth.split()[1] not in json.dumps(profiles)
        print("PASS five registry entries, isolated prompt/provider fingerprints and MCP schema digest, unconfigured profiles unavailable")
        base={"variant":"catalogue","workflow":"single","reads":"sequential"}
        config={"baseline":base,"candidate":dict(base,variant="classic")}
        first, second=[api("/experiments",config) for _ in range(2)]
        assert first["id"]!=second["id"]
        assert first["manifest"]==second["manifest"]
        assert {s["id"] for s in first["manifest"]}=={"discovery","constraints","planning","repeat-budget"}
        for side in ("baseline","candidate"):
            assert first[side]["components"]==second[side]["components"]
            for experiment in (first,second):
                arm=experiment[side]
                assert arm["calls"]==sum(x["calls"] for x in arm["samples"])==15
                assert arm["ms"]==sum(x["ms"] for x in arm["samples"])>0
                assert arm["violations"]==0 and experiment["eligible"]
                assert len(arm["samples"])==8
                p=next(x["evidence"] for x in arm["samples"] if x["suiteId"]=="planning")
                assert [p[x] for x in ("initialPlans","savedPlans","cartLines","orders")]==[0,1,0,0]
                print("PASS",side,arm["calls"],"calls",arm["ms"],"ms",arm["passed"],"hits",arm["violations"],"violations")
            def results(x):
                return [(v["suiteId"],v["id"],v["hit"],v["violations"],v["candidates"]) for v in x[side]["samples"]]
            assert results(first)==results(second)
        with sqlite3.connect(env["DB_PATH"]) as db:
            assert db.execute("select count(*) from users").fetchone()[0]==1
            assert db.execute("select count(*) from meal_plans").fetchone()[0]==0
            db.execute("delete from control_evidence where experiment=?",(first["id"],))
        api("/promote",{"id":first["id"]},409)
        restart()
        snapshot=api()
        saved=next(x for x in snapshot["experiments"] if x["id"]==second["id"])
        for side in ("baseline","candidate"):
            assert saved[side]["samples"]==second[side]["samples"]
        api("/promote",{"id":second["id"]})
        restart()
        assert api()["active"]=="classic"
        api("/promote",{"id":second["id"]},409)
        with sqlite3.connect(env["DB_PATH"]) as db:
            version=db.execute("select max(id) from control_versions").fetchone()[0]
        api("/rollback",{"version":version})
        restart()
        assert api()["active"]=="catalogue"
        api("/promote",{"id":second["id"]},409)
        print("PASS repeated four-suite comparison, matching samples, isolation, missing evidence rejection, durable promotion, rollback and stale baseline rejection")
    finally:
        if child and child.poll() is None:
            child.terminate()
            child.wait()
