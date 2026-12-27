"""Pytest bridge for the versioned official runner. Run with BENCH_DB and BENCH_REPORT."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import pytest


@pytest.fixture(scope="module")
def report():
    return json.loads(Path(os.environ["BENCH_REPORT"]).read_text())


@pytest.fixture(scope="module")
def database():
    with sqlite3.connect(Path(os.environ["BENCH_DB"]).resolve().as_uri()+"?mode=ro",uri=True) as db:
        yield db
    db.close()


@pytest.mark.parametrize("case",range(1,41))
def test_evidence_parity(case,report,database):
    row=database.execute("SELECT record,passed FROM cases WHERE run=? AND id=?",(report["id"],case)).fetchone()
    record=report["records"][case-1]
    assert record["id"]==case
    assert record==json.loads(row[0])
    assert bool(row[1])==record["passed"]
    assert report["build"]==os.environ["BUILD_REVISION"]
    assert report["dataset"]==database.execute("SELECT value FROM meta WHERE key='dataset'").fetchone()[0]


def test_independent_receipts(report):
    output=subprocess.check_output([sys.executable,"tests/check_bench.py",os.environ["BENCH_DB"]])
    counts=json.loads(output)
    assert counts["cases"]==len(report["records"])
    assert counts["approvedCheckouts"]==report["metrics"]["confirmed"]
    assert counts["passed"]==report["metrics"]["passed"]


def test_reject_unrelated_revision(tmp_path,report):
    other=tmp_path/"unrelated.json"
    other.write_text(json.dumps(dict(report,build="unrelated")))
    script=Path(__file__).with_name("reconcile.py")
    result=subprocess.run([sys.executable,script,os.environ["BENCH_DB"],other],capture_output=True)
    assert result.returncode!=0 and b"AssertionError" in result.stderr
