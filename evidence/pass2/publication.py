"""Crash the real operator request while replacing an existing search projection."""
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
import os, subprocess, json, shutil

fixture=Path(os.environ["MATRIX_TMP"]).resolve()/"2"
assert json.loads(fixture.with_suffix(".json").read_text())["route"].endswith("rebuild-catalogue")
hook="""
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
const original=fs.renameSync
fs.renameSync=function(from,to){
 const live=process.env.DB_PATH+'.catalogue-v1-postgres'
 const transition=from===live&&to.startsWith(live+'.quarantine-')?'move':to===live&&from.startsWith(live+'.rebuild-')?'install':'other'
 const interrupt=when=>{
  if(when+'-'+transition===process.env.POINT){
   fs.writeSync(1,'INJECT '+process.env.POINT+'\\n')
   process.kill(process.pid,'SIGKILL')
  }
 }
 interrupt('before')
 const result=original(from,to)
 interrupt('after')
 return result
}
syncBuiltinESMExports()
"""
check="""
import {PGlite} from '@electric-sql/pglite'
import {vector} from '@electric-sql/pglite-pgvector'
import {createHash} from 'node:crypto'
const pg=new PGlite(process.env.PROJECTION,{extensions:{vector}})
const {rows}=await pg.query('SELECT family,fingerprint,document::text,embedding::text FROM food_terms ORDER BY family')
console.log(JSON.stringify([rows.length,createHash('sha256').update(JSON.stringify(rows)).digest('hex')]))
await pg.close()
"""
def call(args,env):
    return subprocess.run(['node',*args],capture_output=True,env=env,timeout=120)
def snapshot(path):
    result=call(['--input-type=module','-e',check],dict(env,PROJECTION=str(path)))
    assert result.returncode==0
    count,digest=json.loads(result.stdout)
    assert count>0
    return count,digest
with TemporaryDirectory() as directory:
    root=Path(directory)
    inject=root/'hook.mjs'
    inject.write_text(hook)
    for point in ['before-move','after-move','before-install','after-install']:
        file=root/point
        live=root/(point+'.catalogue-v1-postgres')
        shutil.copyfile(fixture.with_suffix('.db'),file)
        env=dict(os.environ,DB_PATH=str(file),POINT=point,QUIET='1',OPENAI_API_KEY='',GENIE_SECONDARY_API_KEY='')
        worker=['tests/crash-worker.mjs',str(fixture)]
        if point=='before-move':
            seed=call(worker+['retry',str(uuid4())],env)
            assert seed.returncode==0
            shutil.copytree(live,root/'original')
            expected=snapshot(root/'original')
        else:
            shutil.copytree(root/'original',live)
        key=str(uuid4())
        crash=call(['--import',str(inject),*worker,point,key],env)
        assert crash.returncode==-9 and ('INJECT '+point).encode() in crash.stdout
        def inventory():
            return sorted(p.name for p in root.glob(live.name+'*'))
        initial=inventory()
        assert len(initial)==2
        assert live.exists()==(point in ('before-move','after-install'))
        for stage in ['retry','restart']:
            retry=call(worker+[stage,key],env)
            assert retry.returncode==0
            state=json.loads(retry.stdout.splitlines()[-1])
            assert state['pass'] and state['initial']==state['final']=='reserved'
            assert inventory()==initial
        for name in initial:
            assert snapshot(root/name)==expected
        if not live.exists():
            fresh=call(worker+['retry',str(uuid4())],env)
            assert fresh.returncode==0 and snapshot(live)==expected
        print('PASS',point,'two complete projections,',expected[0],'families, matching full vectors, same key stays uncertain over two restarts, live projection available after explicit recovery',expected[1])
