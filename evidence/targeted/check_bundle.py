"""Validate a published qualification directory without modifying the evidence.

Use the source revision's web files when checking a historical UI inventory.
The original Actions ZIPs and OCI archive are checked in verify_release.py.
This command checks the retained subset and independently reproduces the two
crash reports, the browser inventory and the recorded acceptance totals.
"""

import argparse
import contextlib
import re
import shutil
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

import screens
import verify_matrix
import verify_release
import verify_results
from verify_release import digest, read


def compare_recovery(source, temp, revision, release, label):
    original = source / "secondary"
    scratch = temp / label
    shutil.copytree(original, scratch)
    with contextlib.redirect_stdout(StringIO()):
        verify_matrix.check(scratch, revision, source / "crash-matrix.jsonl")
    for name in ["MATRIX.md", "matrix-summary.json"]:
        assert (original / name).read_bytes() == (scratch / name).read_bytes(), name
    row = read(scratch / "matrix-summary.json")
    assert row == release["recovery"][label]
    assert row["revision"] == revision
    print("PASS", label, row["operations"], "operations", row["storedObservations"], "observations")


def supplemental(extra, revision):
    meta = read(extra / "checks.json")
    assert meta["revision"] == revision
    assert set(meta["runs"]) == {
        "continuity",
        "control",
        "investigate",
        "kitchens",
        "live",
        "operations",
        "reasons",
        "scenarios",
        "signals",
        "states",
        "stream",
    }
    for name, result in meta["runs"].items():
        assert result["exit"] == 0 and result["passLines"] > 0
        assert digest(extra / (name + ".txt")) == result["sha256"], name
    synthesis = (extra / "synthesis.txt").read_text()
    voices = re.findall(
        r"^PASS (eSpeak|Flite) ([a-f0-9]{64}) brownie ([2-9]\d*) segments$", synthesis, re.MULTILINE
    )
    assert [v[0] for v in voices] == ["eSpeak", "Flite", "eSpeak"]
    assert voices[0] == voices[2] and voices[0][1] != voices[1][1]
    assert "Hindi refusal and recovery, no commerce writes" in synthesis
    for text in ["PASS independently selected MCP tools", "PASS independent SQLite plan"]:
        assert text in (extra / "source-assistant.txt").read_text()
    print("PASS 11 supplemental processes, independent assistant and two speech engines")


def verify(root, revision):
    assert re.fullmatch("[a-f0-9]{40}", revision)
    local = root / "local"
    ci = root / "ci"
    release = read(ci / "release.json")
    assert release["revision"] == revision
    verify_results.verify(local, revision)
    supplemental(root / "extra", revision)
    actions = read(ci / "ci-run.json")
    assert actions["headSha"] == revision and actions["conclusion"] == "success"
    assert all(job["conclusion"] == "success" for job in actions["jobs"])
    assert release["actions"]["jobs"] == {j["name"]: j["databaseId"] for j in actions["jobs"]}
    assert release["actions"]["url"] == actions["url"]
    assert release["actions"]["artifacts"] == read(ci / "artifacts.json")
    checksums = release["digests"]
    published_logs = {
        "inspector.log",
        "interruptions.log",
        "product-acceptance.log",
        "release-smoke.log",
        "restart.log",
        "speech_substitution.log",
    }
    retained = 0
    for key, expected in checksums.items():
        _, artifact, relative = key.split("/", 2)
        assert artifact in [
            "verification-evidence",
            "crash-recovery-evidence",
            "integrity-evidence",
        ]
        file = ci / relative.replace("secondary-effects/", "secondary/")
        if file.name in published_logs and not file.exists():
            file = file.with_suffix(".txt")
        if file.is_file():
            assert file.resolve().is_relative_to(ci.resolve())
            assert "sha256:" + digest(file) == expected, key
            retained += 1
    assert retained >= 25
    gate = verify_release.benchmark(ci, local, revision)
    assert gate["run"] == release["evaluation"]["run"]
    assert gate["security"] == read(ci / "release-security.json")
    for field, file in [
        ("scanSha256", "container-vulnerabilities.json"),
        ("sbomSha256", "container.cdx.json"),
    ]:
        assert gate["security"][field] == digest(ci / file)
    assert gate["security"]["imageId"] == read(ci / "layers.json")["imageId"]
    assert not read(ci / "layers.json")["findings"]
    assert (ci / "release-SHA256SUMS").read_text().split() == [
        release["package"]["sha256"],
        release["package"]["name"],
    ]
    linux = (ci / "linux.txt").read_text()
    assert linux.count("PASS isolated Linux filesystem") == 4
    assert linux.count("PASS packaged preference isolation") == 7
    assert linux.count("PASS packaged browser") == 4
    assert "one isolated ₹544 receipt" in linux and "PASS independently selected MCP tools" in linux
    assert (ci / "inspector.txt").read_text().strip() == (
        local / "inspector.txt"
    ).read_text().strip()
    assert (ci / "container-tests.txt").read_text().count("✔ ") == release["tests"]["node"]["pass"]
    assert release["tests"]["node"]["pass"] == (local / "node.txt").read_text().count("✔ ")
    with TemporaryDirectory() as folder:
        tmp = Path(folder)
        compare_recovery(root, tmp, revision, release, "local")
        compare_recovery(ci, tmp, revision, release, "ci")
        assert digest(tmp / "ci/MATRIX.md") == digest(tmp / "local/MATRIX.md")
        screens.validate(ci / "screen-states.jsonl", revision, tmp / "screens.md")
        assert digest(tmp / "screens.md") == digest(ci / "SCREEN_STATES.md")
    print("PASS", retained, "original Actions file digests and matching release", revision)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("revision")
    args = parser.parse_args()
    verify(args.folder, args.revision)
