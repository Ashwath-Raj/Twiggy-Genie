"""Additional profile + tighter order-policy controls for both real checkout transports.

Run with MATRIX_TMP pointing at the same isolated captures used by effects.py.
Only disposable copies are modified. No session or confirmation leaves that directory.
"""

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

prepare = """
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync } from 'node:fs'
import { db,user } from './server/db.ts'
import { authenticate } from './server/auth.ts'
import { preview,updateProfile } from './server/commerce.ts'
import { tighten } from './server/policy.ts'
const file=process.env.FIXTURE
const request=JSON.parse(readFileSync(file))
const {uid,session}=authenticate(request.auth)
updateProfile(uid,{...user(uid),diet:'nonveg',allergens:['egg','dairy'],
                   addresses:[{label:'Test pickup',lat:12.9716,lng:77.5946}]})
tighten(uid,{diet:'veg',allergens:['soy','egg'],budget:135,perItemPrice:115})
const review=preview(uid,session)
assert.equal(review.total,92)
assert.deepEqual(review.limits,{diet:'veg',allergens:['dairy','egg','soy'],budget:135,perItemPrice:115,unresolved:false})
assert.equal(review.destination,'Test pickup')
assert.equal(review.requires_renewal,false)
const body=JSON.parse(request.body)
const args=request.path==='/mcp' ? body.params.arguments : body
assert.ok(args.confirmation_id)
args.confirmation_id=review.confirmation_id
request.body=JSON.stringify(body)
writeFileSync(file,JSON.stringify(request))
db.close()
"""
source = Path(os.environ["MATRIX_TMP"])
build = os.environ["BUILD_REVISION"]
with tempfile.TemporaryDirectory(prefix="twiggy-limits-") as tmp:
    root = Path(tmp)
    env = {
        **os.environ,
        "MATRIX_TMP": tmp,
        "QUIET": "1",
        "OPENAI_API_KEY": "",
        "GENIE_SECONDARY_API_KEY": "",
    }
    for operation in ("28", "58"):
        for ext in (".db", ".json"):
            shutil.copy2(source / (operation + ext), root / (operation + ext))
        subprocess.run(
            ["node", "--input-type=module"],
            input=prepare,
            text=True,
            check=True,
            env={
                **env,
                "DB_PATH": str(root / (operation + ".db")),
                "FIXTURE": str(root / (operation + ".json")),
            },
        )
    for script in ("first", "effects"):
        result = subprocess.run(
            ["python3", "evidence/closure/" + script + ".py", "28", "58"],
            check=True,
            text=True,
            stdout=subprocess.PIPE,
            env=env,
        )
        rows = [json.loads(line) for line in result.stdout.splitlines()]
        assert {row["i"] for row in rows} == {28, 58}
        assert len(rows) == (2 if script == "first" else 6)
        for row in sorted(rows, key=lambda r: (r["i"], r.get("point", ""))):
            assert row["build"] == build and (row["first"] if script == "first" else row["passed"])
            checks = [row["audit"]] if script == "first" else row["audits"]
            for audit in checks:
                assert audit["ownerChecked"]
                if audit["receipt"] == "committed":
                    assert audit["changes"]["order_policy"] == [0, 1]
                    assert any("allergen union" in x for x in audit["business"]["checks"])
                    assert any("approved fingerprint" in x for x in audit["business"]["checks"])
                else:
                    assert audit["receipt"] == "absent" and not audit["changes"]
            print(
                json.dumps(
                    {
                        "build": build,
                        "i": row["i"],
                        "route": row["route"],
                        "point": row.get("point", "first"),
                        "budget": 135,
                        "perItemPrice": 115,
                        "allergens": ["dairy", "egg", "soy"],
                        "diet": "veg",
                        "unresolved": False,
                        "receiptTotal": 92,
                        "states": [audit["receipt"] for audit in checks],
                        "passed": True,
                    }
                ),
                flush=True,
            )
