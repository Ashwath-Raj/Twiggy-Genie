"""Run the independent C-05 observers against one isolated capture and retain only redacted results.

Usage: python3 evidence/targeted/run_effects.py output-directory crash-matrix.jsonl
Set BUILD_REVISION and MATRIX_TMP to the candidate SHA and disposable capture.
"""

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys

from verify_matrix import check


def run(script, *args):
    return subprocess.run(
        [sys.executable, "-u", "evidence/" + script + ".py", *args],
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    ).stdout


def operation(i):
    try:
        return run("closure/effects", str(i))
    except Exception:
        print("Secondary-effect verification failed at operation", i, file=sys.stderr)
        raise


if __name__ == "__main__":
    if not __debug__ or os.environ.get("PYTHONOPTIMIZE"):
        raise RuntimeError("Assertions are required")
    dest = Path(sys.argv[1])
    dest.mkdir(exist_ok=False)
    assert len(list(Path(os.environ["MATRIX_TMP"]).glob("*.json"))) == 66
    (dest / "first.jsonl").write_text(run("closure/first"))
    (dest / "policy.jsonl").write_text(run("targeted/policy_matrix"))
    (dest / "publication.log").write_text(run("pass2/publication"))
    # Independent output streams prevent JSON line interleaving across workers.
    with ThreadPoolExecutor(max_workers=3) as pool, (dest / "effects.jsonl").open("x") as results:
        for i, output in enumerate(pool.map(operation, range(66))):
            results.write(output)
            results.flush()
            print("Checked every crash boundary for operation", i, flush=True)
    check(dest, os.environ["BUILD_REVISION"], Path(sys.argv[2]))
