"""Run the supplied auditor's immutable tests and additionally replay using the new transport.

Usage: python3 tests/replay_audit.py /path/to/Twiggy-Genie-Audit/suite /new/output/path
Only local fixture databases and ephemeral loopback listeners are used.
"""

from pathlib import Path
from tempfile import TemporaryDirectory
import json, os, shutil, subprocess, sys, difflib

suite, output = map(lambda x: Path(x).resolve(), sys.argv[1:])
output.mkdir(exist_ok=True, parents=True)
raw = output / "raw"
raw.mkdir(exist_ok=True)
with TemporaryDirectory() as folder:
    work = Path(folder)

    def execute(script, dest):
        env = {**os.environ, "E": str(dest), "TMPDIR": folder}
        env.pop("OPENAI_API_KEY", None)
        subprocess.run(["node", str(script)], env=env, check=True)
        return json.loads((dest / (script.stem + ".json")).read_text())["summary"]

    report = {"protocol": execute(suite / "protocol.mjs", output)}
    original = (suite / "local.mjs").read_text()
    client = (
        original.replace(
            "export async function say(t,text){",
            "const actions = new Map()\nexport async function say(t,text){",
        )
        .replace(
            "good('chat',t,{text})", "good('chat',t,{text,action_id:actions.get(t)})"
        )
        .replace(
            "assert(r);return r.value",
            "assert(r);actions.set(t,r.value.action_id);return r.value",
        )
    )
    assert (
        "action_id:actions.get(t)" in client
        and "actions.set(t,r.value.action_id)" in client
    )
    (work / "local.mjs").write_text(client)
    (output / "transport.diff").write_text(
        "".join(
            difflib.unified_diff(
                original.splitlines(True),
                client.splitlines(True),
                fromfile="audit/local.mjs",
                tofile="transport/local.mjs",
            )
        )
    )
    for name in ["conversation", "followups"]:
        script = suite / (name + ".mjs")
        report["original-" + name] = execute(script, raw)
        shutil.copyfile(script, work / script.name)
        report[name] = execute(work / script.name, output)
    print(json.dumps(report, indent=2))
    assert all(
        report[key]["failed"] == 0 for key in ["protocol", "conversation", "followups"]
    )
