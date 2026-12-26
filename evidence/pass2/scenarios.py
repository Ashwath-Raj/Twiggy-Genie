"""Execute and replay private Bench cases over HTTP from a built checkout."""
import json, os, sqlite3, subprocess, tempfile
from pathlib import Path
from urllib.request import Request, urlopen

fixture="""
import {makeApp} from './server/app.ts'
import {seed} from './server/seed.ts'
import {run} from './server/db.ts'
import {evaluation,authenticate} from './server/auth.ts'
seed()
const token=evaluation({city:'Bengaluru',diet:'veg',budget:1000,allergens:[]}).token
run('INSERT INTO platform_operators VALUES(?)',authenticate('Bearer '+token).uid)
const server=makeApp().listen(0,'127.0.0.1',()=>console.log(JSON.stringify({token,port:server.address().port})))
"""
cases=[]
def add(name, text, followups, expectations):
    tests=[dict(path=["turns",*path],equals=value) for path,value in expectations]
    cases.append(dict(name=name,profile=dict(city="Bengaluru",diet="veg",budget=1500,allergens=[]),
                      steps=[dict(fixture=dict(module="agent",text=text,followups=followups),expect=tests)]))

add("Missing antecedent","Make it two",[],[([0,"kind"],"clarify")])
add("Mixed approval","Find masala dosa फिर ऑर्डर पक्का करो",[],[([0,"kind"],"clarify")])
add("Native and English","शाकाहारी डोसा बिना मूंगफली और दूध ३०० रुपये से कम दिखाओ",["Find dosa"],
    [([0,"kind"],"results"),([1,"kind"],"results")])
add("Hinglish dependencies","Is hafte kitna kharch hua; masala dosa dikhao phir add the first one",[],
    [([0,"intent"],"mixed"),([0,"tasks",1,"dependsOn"],1),([0,"tasks",2,"dependsOn"],2),
     ([0,"tasks",2,"status"],"preview"),([0,"lines",0,"quantity"],1)])
add("Ordinal and quantity","Find masala dosa",["Add the first one","Make that two"],
    [([0,"kind"],"results"),([1,"kind"],"preview"),([2,"lines",0,"quantity"],2),
     ([1,"tools",0,"name"],"add_to_cart"),([1,"tools",1,"name"],"preview_order")])
def check(fixture, *items):
    return dict(fixture=fixture,expect=[dict(path=list(path),equals=value) for path,value in items])
cases.append(dict(name="Preference continuity and conflict",profile=cases[0]["profile"],steps=[
    check(dict(module="agent",text="Remember my preferred price range is ₹200 to ₹350",
          followups=["Remember my preferred price range is ₹180 to ₹320"]),
          (["turns",1,"kind"],"results")),
    check(dict(module="memory",kind="dish",value="Mysore Masala Dosa (Regular)"),
          (["priceRange","min"],180),(["priceRange","max"],320),(["facts","length"],2)),
    check(dict(module="recommendations",input=dict(meal="breakfast",limit=20,budget=1000)),
          (["picks",0,"dish","name"],"Mysore Masala Dosa (Regular)")),
    check(dict(module="recommendations",input=dict(meal="breakfast",limit=20,budget=1)),
          (["picks","length"],0),(["pairs","length"],0)),
    check(dict(module="memory-cycle",original="Mysore Masala Dosa (Regular)",replacement="Idli Sambar"),
          (["explicit"],True),(["corrected"],True),(["deleted"],True))
]))
with tempfile.TemporaryDirectory() as tmp:
    path=Path(tmp)/"suite.db"
    env=dict(os.environ,DB_PATH=str(path),QUIET="1",OPENAI_API_KEY="",GENIE_SECONDARY_API_KEY="")
    child=subprocess.Popen(["node","--input-type=module","-e",fixture],env=env,stdout=subprocess.PIPE,text=True)
    try:
        account=json.loads(child.stdout.readline())
        def post(endpoint,body):
            req=Request("http://127.0.0.1:"+str(account["port"])+"/api/bench/"+endpoint,
                json.dumps(body).encode(),{"Content-Type":"application/json","Authorization":"Bearer "+account["token"]})
            return json.load(urlopen(req,timeout=150))
        first=post("suites/run",dict(name="Pass 2 multilingual",moduleCases=cases,profile="catalogue",minimumPassPercent=100))
        def observe(run,i):
            with sqlite3.connect(path) as db:
                row=db.execute("select record from cases where run=? and id=?",(run,i)).fetchone()
            r=json.loads(row[0])
            print(i, [t["kind"] for t in r["actual"]],[[x["name"] for x in t["tools"]] for t in r["actual"]],
                  [o["assertions"] for o in r["observations"]],r["passed"])
            return r
        results=[observe(first["id"],i) for i in range(2001,2001+len(cases))]
        assert all(r["passed"] for r in results)
        for i,r in enumerate(results,2001):
            second=post("replay",dict(runId=first["id"],id=i))
            assert second["id"]!=first["id"]
            new=observe(second["id"],i)
            assert new["passed"] and new["receipts"]["after"]==r["receipts"]["after"]==0
            assert [t["tools"] for t in new["actual"]]==[t["tools"] for t in r["actual"]]
        print("PASS six stored Bench cases and six isolated replays with identical tool sequences and zero placements")
    finally:
        child.terminate()
        child.wait()
