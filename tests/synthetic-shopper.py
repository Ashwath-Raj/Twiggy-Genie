"""Isolated assistant acceptance only. Separate synthetic buyer, no real orders."""
import json
import os
import sqlite3
import subprocess
from pathlib import Path

assert os.environ["BASE_URL"].startswith("http://127.0.0.1:")
database = Path(os.environ["DB_PATH"]).resolve().as_uri()+"?mode=ro"
with sqlite3.connect(database, uri=True) as db:
    assert not db.execute("SELECT id FROM orders").fetchall()
    with subprocess.Popen(["node", "tests/local-assistant.mjs"], text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        for line in child.stdout:
            if not line.startswith("CONSENT "):
                print(line.strip(), flush=True)
                continue
            preview = json.loads(line[8:])
            [(owner, dish, count)] = db.execute("SELECT uid,did,qty FROM cart")
            assert preview["items"] == [{"id": dish, "quantity": 1}] and count == 1
            assert 0 < preview["total"] <= 800
            assert db.execute("SELECT uid FROM confirmations").fetchall() == [(owner,)]
            assert db.execute("SELECT uid FROM meal_plans").fetchall() == [(owner,)]
            assert not db.execute("SELECT id FROM orders").fetchall()
            print("Synthetic shopper approves the displayed preview", flush=True)
            child.stdin.write("APPROVE "+preview["reference"]+"\n")
            child.stdin.flush()
        assert child.wait() == 0
    [(buyer, receipt)] = db.execute("SELECT uid,receipt FROM orders")
    assert buyer == owner and json.loads(receipt)["total"] == preview["total"]
    assert not db.execute("SELECT uid FROM cart").fetchall()
    print("PASS independent SQLite plan, owner, total, one receipt, cleared cart")
