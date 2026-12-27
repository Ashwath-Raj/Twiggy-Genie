"""Independently inspect the domain stores between real process terminations.
Run from the checkout with MATRIX_TMP created by tests/capture-mutations.mjs.
Only non-sensitive observations go to stdout. Each operation gets a private file.
"""
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

tables = """
runs runs projection control_experiments menu_drafts menu_drafts proposals proposals dialogue
memory_facts memory_facts preference_episodes memory_revisions memory_facts control_versions control_versions
simulation_jobs simulation_jobs simulation_jobs simulation_scenarios simulation_scenarios
food_import_events food_imports order_policy recommendation_feedback recommendation_feedback
cart cart orders orders users catalogue_versions catalogue_version_audit restaurant_overrides
restaurant_weekly_hours dishes dishes inventory order_simulation orders meal_plans meal_plans
meal_plans meal_plans cart reminder_notices reminder_settings draft_reminders draft_reminders
spending_targets shared_groups group_members group_lines shared_groups menu_drafts
menu_review_publications menu_drafts cart orders orders cart cart shared_groups group_members users meal_plans
""".split()
assert len(tables)==66
root = Path(os.environ["MATRIX_TMP"])
routes = [x for block in Path("tests/mutation-contract.test.ts").read_text().split("keyed: [")[1:3]
          for x in re.findall("'([^']+)'", block.split("]")[0])]
assert len(set(routes))==len(tables)


def observe(file, i):
    name=tables[i]
    if name=="projection":
        files=list(file.parent.glob(file.name+".catalogue-v*-postgres/PG_VERSION"))
        return (len(files),bool(files))
    with sqlite3.connect(file.resolve().as_uri()+"?mode=ro",uri=True) as db:
        sql="SELECT * FROM "+name
        # A recovered simulation can advance status and journal progress. Check the durable job identity.
        if name=="simulation_jobs" and i!=18:
            sql="SELECT id,uid,started FROM simulation_jobs ORDER BY id"
        if name=="users":
            sql+=" WHERE id<="+str(owners[i])
        rows=db.execute(sql).fetchall()
        return (len(rows),hashlib.sha256(repr(rows).encode()).digest())



def race(file,fixture,key):
    # Use the production app and the same transport adapter as the crash injector.
    # Each child binds a different port and waits until both have opened the database.
    preamble, sep, rest = Path("tests/crash-worker.mjs").read_text().partition("const initial = outcome()")
    assert sep
    program = preamble + """
    console.log('ready',outcome())
    await once(process.stdin,'data')
    console.log(JSON.stringify(await invoke(auth)))
    process.exit(0)
    """
    if int(fixture.name)>=57:
        # Compare each transport result in its worker with the durable owner rows.
        # No returned credentials, names, tokens or receipt contents leave the child.
        checks="""
        const payload = JSON.parse(text).result
        const v=payload.structuredContent
        const name=JSON.parse(body).params.name
        assert.ok(!payload.isError)
        assert.deepEqual(JSON.parse(payload.content[0].text),v)
        if(['add_to_cart','remove_from_cart','update_cart_item'].includes(name)){
          const items=db.prepare('SELECT did,qty FROM cart WHERE uid=? ORDER BY did').all(uid)
          assert.deepEqual(items.map(x=>[x.did,x.qty]),v.items.map(x=>[x.id,x.quantity]).sort())
          assert.equal(v.total,v.items.reduce((n,x)=>n+x.quantity*x.price,0))
        } else if(['place_order','cancel_order'].includes(name)){
          const row=db.prepare('SELECT status,receipt FROM orders WHERE uid=? AND id=?').get(uid,v.order_id)
          assert.equal(v.status,row.status)
          assert.equal(v.total,JSON.parse(row.receipt).total)
          assert.equal(db.prepare('SELECT count(*) n FROM order_audit WHERE oid=? AND status=?').get(v.order_id,v.status).n,1)
        } else if(name==='create_group_order'){
          assert.equal(db.prepare('SELECT host FROM shared_groups WHERE id=?').get(v.group.id).host,uid)
        } else if(name==='join_group_order'){
          assert.equal(db.prepare('SELECT removed FROM group_members WHERE gid=? AND uid=?').get(v.id,uid).removed,0)
        } else if(name==='update_user_preferences'){
          const stored=JSON.parse(db.prepare('SELECT profile FROM users WHERE id=?').get(uid).profile)
          for (const field of Object.keys(JSON.parse(body).params.arguments)) assert.deepEqual(v.profile[field],stored[field])
        } else if(name==='generate_meal_plan'){
          const stored=JSON.parse(db.prepare('SELECT body FROM meal_plans WHERE uid=? AND id=?').get(uid,v.id).body)
          assert.deepEqual(v.slots.map(({date,meal,dish_id,quantity,cost})=>[date,meal,dish_id,quantity,cost]),stored.slots.map(s=>[s.date,s.meal,s.dish_id,s.quantity??1,s.plannedCost]))
          assert.equal(v.total,stored.slots.reduce((sum,s)=>sum+s.plannedCost,0))
        } else assert.fail('Missing result check')
        """
        assert "const text = await response.text()" in program
        program=program.replace("const text = await response.text()", "const text = await response.text();"+checks)
        program=program.replace("status: response.status,", "status: response.status, resultMatchesOwner:true,")
    # Use file mode because the Digital Twin creates worker threads which
    # inherit execArgv and cannot run with --input-type=module.
    runner=tempfile.NamedTemporaryFile(mode="w",suffix=".mjs",dir="tests")
    runner.write(program)
    runner.flush()
    children=[]
    try:
        for _ in range(2):
            proc=subprocess.Popen(["node",runner.name,str(fixture),"race",key],
                env=dict(os.environ,DB_PATH=str(file),QUIET="1",OPENAI_API_KEY="",
                    GENIE_SECONDARY_API_KEY="",STEP_MS="300000"),stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,text=True)
            children.append(proc)
        ready=[child.stdout.readline().strip() for child in children]
        for child in children:
            if child.poll() is None:
                child.stdin.write("go\n")
                child.stdin.flush()
        answers=[]
        for child in children:
            stdout,stderr=child.communicate(timeout=130)
            if child.returncode:
                answers.append({"error":"worker failed","busy":"database is locked" in stderr})
            else:
                answers.append(json.loads(stdout.splitlines()[-1]))
        return ready,answers
    finally:
        for child in children:
            if child.poll() is None:
                child.kill()
                child.wait()
        runner.close()

def base(source,file,i,expected):
    if i not in (0,1,2,3,4,5,16,17,18):
        return "standard"
    if i==2:
        return "catalogue publication" if observe(file,i)[0] else "no publication"
    with sqlite3.connect(file.resolve().as_uri()+"?mode=ro",uri=True) as db:
        db.execute("ATTACH DATABASE ? AS prior",(source.resolve().as_uri()+"?mode=ro",))
        if i==18:
            cancelled=db.execute("SELECT count(*) FROM simulation_jobs j JOIN prior.simulation_jobs p ON j.id=p.id WHERE j.status='cancelled' AND p.status IN ('pending','running')").fetchone()[0]
            assert cancelled==1
            return "one cancelled job"
        table=tables[i]
        ids=db.execute("SELECT id FROM main."+table+" EXCEPT SELECT id FROM prior."+table).fetchall()
        if expected=='reserved':
            assert not ids
            return "no new result"
        [(key,)]=ids
        if i in (0,1):
            (count,)=db.execute("SELECT count(*) FROM cases WHERE run=?",(key,)).fetchone()
            assert count>0
            assert db.execute("SELECT count(*) FROM cases").fetchone()[0]-db.execute("SELECT count(*) FROM prior.cases").fetchone()[0]==count
            return str(count)+" linked cases"
        if i==3:
            result=json.loads(db.execute("SELECT result FROM control_experiments WHERE id=?",(key,)).fetchone()[0])
            for arm in ("baseline","candidate"):
                assert result[arm]["calls"]==sum(s["calls"] for s in result[arm]["samples"])>0
            return "one paired experiment"
        if i in (4,5):
            owner,original=db.execute("SELECT uid,original FROM menu_drafts WHERE id=?",(key,)).fetchone()
            assert original and owner
            return "one saved source"
        report,status=db.execute("SELECT r.report,j.status FROM simulation_runs r JOIN simulation_jobs j USING(id,uid) WHERE j.id=?",(key,)).fetchone()
        arms=db.execute("SELECT attempts,result FROM simulation_arm_journal WHERE job=? ORDER BY position",(key,)).fetchall()
        assert status=="complete" and arms and all(a==1 for a,_ in arms)
        assert [json.loads(row) for _,row in arms]==json.loads(report)["results"]
        return str(len(arms))+" completed arms, one attempt apiece"



def linked(source,file,i,expected):
    with sqlite3.connect(file.resolve().as_uri()+"?mode=ro",uri=True) as db:
        db.execute("ATTACH DATABASE ? AS prior",(source.resolve().as_uri()+"?mode=ro",))
        sql=lambda s,*args: db.execute(s,args).fetchall()
        assert sql("PRAGMA integrity_check")==[("ok",)]
        assert not sql("PRAGMA foreign_key_check")
        if i in [28,58]:
            [(oid,uid,receipt,consent,status)]=sql("SELECT id,uid,receipt,confirmation,status FROM orders WHERE id NOT IN (SELECT id FROM prior.orders)")
            assert status=="PLACED"
            assert sql("SELECT uid FROM prior.confirmations WHERE hash=?",consent)==[(uid,)]
            assert not sql("SELECT uid FROM confirmations WHERE hash=?",consent)
            assert not sql("SELECT did FROM cart WHERE uid=?",uid)
            assert not sql("SELECT uid FROM order_policy WHERE uid=?",uid)
            lines=json.loads(receipt)["items"]
            assert sorted((x["id"],x["quantity"]) for x in lines)==sql("SELECT did,qty FROM prior.cart WHERE uid=? ORDER BY did",uid)
            assert sql("SELECT status FROM order_audit WHERE oid=?",oid)==[("PLACED",)]
            return "one order, prior cart matched, consent consumed, cart and policy cleared, one audit entry"
        if i in [29,39,59]:
            [(oid,old,new)]=sql("SELECT a.id,b.status,a.status FROM orders a JOIN prior.orders b USING(id) WHERE a.status<>b.status AND a.receipt=b.receipt")
            if i!=39:assert new=="CANCELLED"
            assert sql("SELECT previous,status FROM order_audit WHERE oid=? AND seq>(SELECT max(seq) FROM prior.order_audit)",oid)==[(old,new)]
            return "immutable receipt and one matching status transition"
        if i in [45,46,47,48]:
            assert not sql("SELECT * FROM orders EXCEPT SELECT * FROM prior.orders")
            assert not sql("SELECT * FROM prior.orders EXCEPT SELECT * FROM orders")
            assert not sql("SELECT reminder,due,uid FROM reminder_notices EXCEPT SELECT reminder,due,uid FROM prior.reminder_notices")
            if i==45:
                assert sql("SELECT count(*) FROM reminder_notices n JOIN prior.reminder_notices p USING(reminder,due,uid) WHERE n.seen_at IS NOT NULL AND p.seen_at IS NULL")==[(1,)]
            return "no spurious notification or order"+(", exactly one inbox notice read" if i==45 else "")
    return base(source,file,i,expected)

def audit(file,source,i,key,state,at_crash=False,recovered_absence=False,point='after-committed',race_results=(),stages=()):
    """Check the owner, request ledger and relational invariants before any retry."""
    auth=json.loads(source.with_suffix('.json').read_text())['auth']
    sha=lambda text:hashlib.sha256(text.encode()).hexdigest()
    with sqlite3.connect(file.resolve().as_uri()+"?mode=ro",uri=True) as db:
        db.execute("ATTACH DATABASE ? AS prior",(source.resolve().as_uri()+"?mode=ro",))
        sql=lambda s,*args: db.execute(s,args).fetchall()
        [(owner,)]=sql('SELECT uid FROM prior.sessions WHERE hash=?',sha(auth.split()[-1]))
        receipts=[]
        for table,col in [('mutation_receipts','key_hash'),('cart_requests','key_hash'),('group_creation_requests','digest'),('plan_requests','digest')]:
            status="CASE WHEN response='null' THEN 'reserved' ELSE 'committed' END" if table=='mutation_receipts' else "'committed'"
            receipts+=sql(f'SELECT uid,{status} FROM {table} WHERE {col}=?',sha(key))
        assert receipts==([] if state=='absent' else [(owner,state)]),(i,state,len(receipts))
        assert sql('PRAGMA quick_check')==[('ok',)]
        assert not sql('PRAGMA foreign_key_check')
        changes={}
        for name in ('orders','order_audit','inventory','cart','confirmations','order_policy','memory_orders','memory_revisions','memory_facts','recommendation_feedback_history','ops_events','reminder_notices','draft_reminders','simulation_jobs','simulation_arm_journal','food_import_events','catalogue_version_audit','group_receipts','planned_cart_origins','planned_purchase_origins','meal_plans','menu_review_publications'):
            def count(a,b):
                return sql(f'SELECT count(*) FROM (SELECT * FROM {a}.{name} EXCEPT SELECT * FROM {b}.{name})')[0][0]
            delta=[count('main','prior'),count('prior','main')]
            if any(delta): changes[name]=delta
        if state!='committed':
            if i == 18 and changes:
                # The worker resumes before the cancellation HTTP request arrives.
                assert changes == {'simulation_arm_journal':[1,1]}
                assert sql('''SELECT a.attempts-b.attempts FROM simulation_arm_journal a
                    JOIN prior.simulation_arm_journal b USING(job,position)
                    JOIN simulation_jobs j ON j.id=a.job
                    WHERE j.uid=? AND j.status='running' AND a.result IS NULL
                    AND b.result IS NULL AND a.attempts<>b.attempts''',owner)==[(1,)]
            else:
                assert not changes,(i,changes)
        else:
            assert changes.get('reminder_notices')==([1,1] if i==45 else None),(i,changes)
            if i in (16,17):
                [(job,uid,status)]=sql('SELECT id,uid,status FROM simulation_jobs WHERE id NOT IN (SELECT id FROM prior.simulation_jobs)')
                assert uid==owner and status==('pending' if at_crash else 'complete')
                [(receipt,)]=sql('SELECT response FROM mutation_receipts WHERE uid=? AND key_hash=?',owner,sha(key))
                assert json.loads(receipt)['id']==job
                if at_crash:
                    assert not sql('SELECT 1 FROM simulation_arm_journal WHERE job=?',job)
                    assert not sql('SELECT 1 FROM simulation_runs WHERE id=?',job)
                else:
                    assert sql('SELECT uid FROM simulation_runs WHERE id=?',job)==[(owner,)]
            if i in (28,29,39,58,59):
                assert changes['order_audit']==[1,0]
            if i in (28,58):
                assert sql('SELECT uid FROM orders WHERE id NOT IN (SELECT id FROM prior.orders)')==[(owner,)]
            if i in (40,42,65):
                assert sql('SELECT uid FROM meal_plans WHERE id NOT IN (SELECT id FROM prior.meal_plans)')==[(owner,)]
        from values import verify
        if state=='committed':
            verify(source,file,i,tables)
            if not (at_crash and i in (16,17)):
                linked(source,file,i,state)
        elif i not in (2,18):
            assert observe(source,i)==observe(file,i)
        from domains import inspect
        business=inspect(db,source,file,i,owner,state,at_crash,recovered_absence,point)
        from telemetry import check
        telemetry=check(db,source,i,state,point,at_crash,race_results,stages)
        return {'telemetry':telemetry,'business':business,'domainAssertion':'committed-values' if state=='committed' else 'prior-or-reservation','receipt':state,'ownerChecked':True,'changes':changes}

def test(i):
    fixture=root/str(i)
    assert json.loads(fixture.with_suffix(".json").read_text())["route"]==routes[i]
    source=fixture.with_suffix(".db")
    with sqlite3.connect(source.resolve().as_uri()+"?mode=ro",uri=True) as db:
        owners[i]=db.execute("SELECT max(id) FROM users").fetchone()[0]
    before=observe(source,i)
    points=["after-committed","before-receipt","before-committed"]
    if i<6:
        points+=["before-reserved","after-reserved","before-job-result"]
    reference=None
    for point in points:
        key=str(uuid4())
        expected="committed" if point=="after-committed" else (
            "reserved" if i<6 and point in ("before-committed","after-reserved","before-job-result") else "absent")
        with tempfile.TemporaryDirectory() as tmp:
            file=Path(tmp)/"test"
            shutil.copyfile(source,file)
            def invoke(stage):
                return subprocess.run(["node","tests/crash-worker.mjs",str(fixture),stage,key],
                    env=dict(os.environ, DB_PATH=str(file),QUIET="1",OPENAI_API_KEY="",GENIE_SECONDARY_API_KEY="",STEP_MS="300000"),
                    capture_output=True,timeout=140)
            crash=invoke(point)
            injected=crash.returncode==-9 and ("INJECT "+point).encode() in crash.stdout
            saved=observe(file,i)
            assert injected, (i,point,'expected process termination')
            checks=[audit(file,source,i,key,expected,at_crash=True,point=point)]
            final="reserved" if expected=="reserved" else "committed"
            ready,answers=race(file,fixture,key) if injected else ([],[])
            afterRace=observe(file,i)
            checks.append(audit(file,source,i,key,final,recovered_absence=expected=='absent',point=point,race_results=answers))
            valid=ready==["ready "+expected]*2 and (
                all(x.get("uncertain") for x in answers) if expected=="reserved" else
                any(x.get("ok") for x in answers) and all(x.get("ok") or
                    (i<6 and x.get("uncertain") and expected=="absent") for x in answers))
            stages=[]
            outcomes=[]
            for stage in ("retry","restart") if injected else ():
                child=invoke(stage)
                if child.returncode:
                    break
                result=json.loads(child.stdout.splitlines()[-1])
                stages.append(result)
                checks.append(audit(file,source,i,key,final,recovered_absence=expected=='absent',point=point,race_results=answers,stages=stages))
                outcomes.append(observe(file,i))
            if point=="after-committed":
                reference=saved[0]-before[0]
            stable=(len(stages)==2 and stages[0]["initial"]==("reserved" if expected=="reserved" else "committed") and
                    stages[1]["initial"]==stages[0]["final"] and all(r["pass"] for r in stages) and
                    afterRace==outcomes[0]==outcomes[1] and (expected=="absent" or saved==outcomes[0]))
            # Late termination happens after publication, before the receipt
            # update. Only that boundary requires a projection without a result.
            published=i==2 and point in ("before-committed","before-job-result")
            prior=(saved!=before if expected=="committed" or published else saved==before)
            effect=(len(outcomes)==2 and (outcomes[0]==saved if expected=="reserved" else
                    outcomes[0]!=before and outcomes[0][0]-before[0]==reference))
            stable_business=[{k:v for k,v in row.items() if k!='telemetry'} for row in checks[1:]]
            assert stable_business==[stable_business[0]]*3
            if expected != "absent":
                first=checks[0]['changes'].copy()
                recovered=checks[1]['changes'].copy()
                if i in (16,17):
                    assert recovered.pop('simulation_arm_journal')[0]>0
                assert first==recovered
            print(json.dumps(dict(audits=checks,build=os.environ["BUILD_REVISION"],route=routes[i],i=i,point=point,table=tables[i],
                expected=expected,injected=injected,counts=[before[0],saved[0],afterRace[0]]+[s[0] for s in outcomes],
                changedAtCrash=saved!=before,prior=prior,stable=stable,effect=effect,stages=stages,ready=ready,race=answers,raceValid=valid,
                linked=linked(source,file,i,expected),passed=bool(injected and valid and stable and prior and effect))),flush=True)


owners={}
if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(test,map(int,sys.argv[1:]) if sys.argv[1:] else range(66)))
