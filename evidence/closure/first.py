"""Run from the candidate root with isolated MATRIX_TMP. Inspect the first commit before any replay."""
from pathlib import Path
import traceback
import hashlib, json, os, shutil, sqlite3, subprocess, sys, tempfile
from uuid import uuid4
from effects import audit, linked, root, routes, tables

def check(i):
    fixture=root/str(i)
    request=json.loads(fixture.with_suffix('.json').read_text())
    assert request['route']==routes[i]
    try:
        body=json.loads(request.get('body','{}'))
        if i>=57:body=body['params']['arguments']
    except (ValueError,TypeError):body={}
    source=fixture.with_suffix('.db')
    with tempfile.TemporaryDirectory() as tmp:
        key=str(uuid4())
        file=Path(tmp)/'test'
        shutil.copyfile(source,file)
        child=subprocess.run(['node','tests/crash-worker.mjs',str(fixture),'after-committed',key],env=dict(os.environ,DB_PATH=str(file),QUIET='1',OPENAI_API_KEY='',GENIE_SECONDARY_API_KEY='',STEP_MS='300000'),capture_output=True,timeout=160)
        assert child.returncode==-9 and b'INJECT after-committed' in child.stdout, 'injection'
        obs=audit(file,source,i,key,'committed',at_crash=True)
        check='one pending job and matching receipt before worker dispatch' if i in (16,17) else linked(source,file,i,'committed')
        from values import verify
        verify(source,file,i,tables)
        print(json.dumps(dict(i=i,route=routes[i],first=True,build=os.environ['BUILD_REVISION'],ownership=True,linked=check,audit=obs)),flush=True)


failed = False
for i in (map(int,sys.argv[1:]) if sys.argv[1:] else range(66)):
    try:check(i)
    except Exception as e:
        failed = True
        print(i,type(e).__name__,traceback.extract_tb(e.__traceback__)[-1].lineno,file=sys.stderr,flush=True)
if failed:
    sys.exit(1)
