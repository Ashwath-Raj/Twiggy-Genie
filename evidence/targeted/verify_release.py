"""Reconcile raw Actions downloads, independent client runs and local results.

Run after tests, from the tested checkout. Only the hashes, counters, build IDs
and artifact links returned by this script belong in the public release receipt.
"""

import argparse
import json
import re
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile


def digest(path):
    h = sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def archive(folder, artifact, revision):
    """The signature of an individual report cannot substitute for the Actions ZIP digest."""
    path = folder / "downloads" / f"{artifact['id']}.zip"
    assert path.stat().st_size == artifact["size_in_bytes"]
    assert "sha256:" + digest(path) == artifact["digest"]
    candidate = artifact["name"] == "twiggy-local-candidate-" + revision
    root = folder if candidate else folder / "ci" / artifact["name"]
    expected = (
        {"twiggy-" + revision[:12] + ".tar.gz", "SHA256SUMS"}
        if candidate
        else {str(f.relative_to(root)) for f in root.rglob("*") if f.is_file()}
    )
    with ZipFile(path) as contents:
        files = [info for info in contents.infolist() if not info.is_dir()]
        assert len(expected) == len(files) > 0 and {i.filename for i in files} == expected
        for info in files:
            target = root / info.filename
            assert root.resolve() in target.resolve().parents
            assert info.file_size == target.stat().st_size
            with contents.open(info) as src, target.open("rb") as local:
                while data := src.read(1024 * 1024):
                    assert data == local.read(len(data))
                assert not local.read(1)


def actions(folder, revision):
    run = read(folder / "ci-run.json")
    assert run["status"] == "completed" and run["conclusion"] == "success"
    assert run["headSha"] == revision
    assert re.fullmatch(r"https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/\d+", run["url"])
    jobs = {j["name"]: j["databaseId"] for j in run["jobs"]}
    assert set(jobs) == {
        "integrity",
        "Keyed HTTP and MCP process recovery",
        "Application and package",
        "verify",
    } and len(jobs) == len(run["jobs"])
    for j in run["jobs"]:
        assert j["conclusion"] == "success" and j["status"] == "completed"
        for step in j["steps"]:
            if step["name"] == "Show recent container logs on failure":
                assert step["conclusion"] == "skipped"
            else:
                assert step["conclusion"] == "success", step["name"]
    rows = read(folder / "artifacts.json")
    assert len(rows) == 4 and {r["name"] for r in rows} == {
        "verification-evidence",
        "crash-recovery-evidence",
        "integrity-evidence",
        "twiggy-local-candidate-" + revision,
    }
    for r in rows:
        assert r["size_in_bytes"] > 0 and re.fullmatch(r"sha256:[a-f0-9]{64}", r["digest"])
        archive(folder, r, revision)
    return {"url": run["url"], "jobs": jobs, "artifacts": rows}


def recovery(folder, revision):
    """Compare two complete observer runs while keeping their own timing and race data."""
    summary = {}
    for label, parent, name in [
        ("local", folder, "secondary"),
        ("ci", folder / "ci/crash-recovery-evidence", "secondary-effects"),
    ]:
        where = parent / name
        row = read(where / "matrix-summary.json")
        assert row["revision"] == revision
        assert row["ciMatrixSha256"] == digest(parent / "crash-matrix.jsonl")
        assert set(row["sha256"]) == {
            "first.jsonl",
            "effects.jsonl",
            "policy.jsonl",
            "publication.log",
        }
        for file, expected in row["sha256"].items():
            assert digest(where / file) == expected
        assert row["operations"] == row["firstCommits"] == 66
        assert row["crashBoundaries"] == 216 and row["storedObservations"] == 864
        assert row["vectorObservations"] == 18 and row["catalogueObservations"] == 36
        assert row["restrictedObservations"] == 26 and row["publications"] == 4
        summary[label] = row
    assert digest(folder / "secondary/MATRIX.md") == digest(
        folder / "ci/crash-recovery-evidence/secondary-effects/MATRIX.md"
    )
    for key in summary["local"]:
        # Different platforms may round quantized vectors differently. Each
        # observation must match the local encoder and all four local swaps.
        if key not in ("sha256", "ciMatrixSha256", "vectorDigest"):
            assert summary["local"][key] == summary["ci"][key], key
    return summary


def benchmark(ci, local, revision):
    run = read(ci / "official.json")
    ref = read(local / "official.json")
    preflight = read(ci / "preflight.json")
    assert preflight["eligible"] is True and not preflight["reasons"]
    assert preflight["revision"] == run["build"] == ref["build"] == revision
    assert preflight["run"] == run["id"] != ref["id"]
    assert preflight["started"] == run["started"] <= preflight["checkedAt"]
    assert preflight["configuration"] == run["configuration"] == ref["configuration"]
    assert run["configuration"]["dataset"] == run["dataset"] == ref["dataset"]
    assert preflight["metrics"] == run["metrics"]
    assert len(run["records"]) == len(ref["records"]) == run["metrics"]["n"] == 40
    for n, (a, b) in enumerate(zip(run["records"], ref["records"], strict=True), 1):
        assert a["id"] == b["id"] == n
        for k in (
            "input",
            "expected",
            "passed",
            "attempted",
            "confirmed",
            "receipts",
            "failedOrders",
            "duplicates",
            "checks",
            "failure",
        ):
            assert a[k] == b[k], (n, k)
    for key, passed in [("passed", True), ("failed", False)]:
        assert preflight[key] == [r["id"] for r in run["records"] if r["passed"] is passed]
    assert preflight["failed"] == [5, 6, 15, 20, 29, 34]
    diagnoses = read(ci / "diagnoses.json")
    assert diagnoses["run"] == run["id"] and diagnoses["source"] == revision
    assert [c["id"] for c in diagnoses["cases"]] == preflight["failed"]
    assert all(
        c["eligibleExact"] == 0 and not any(c["persisted"].values()) for c in diagnoses["cases"]
    )
    assert read(ci / "receipt-check.json") == read(local / "receipts.json")
    return preflight


def security(ci, integrity, gate):
    audit = read(integrity / "npm-audit.json")["metadata"]
    assert not audit["vulnerabilities"]["total"]
    assert "no leaks found" in (integrity / "secrets.log").read_text()
    report = read(ci / "release-security.json")
    assert gate["security"] == report
    scan = read(ci / "container-vulnerabilities.json")
    assert scan["Metadata"]["ImageID"] == report["imageId"]
    assert report["scanSha256"] == digest(ci / "container-vulnerabilities.json")
    assert report["sbomSha256"] == digest(ci / "container.cdx.json")
    assert report["releaseFindings"] == report["fixableFindings"] == 0
    sbom = read(ci / "container.cdx.json")
    assert sbom["bomFormat"] == "CycloneDX" and sbom["components"]
    assert scan["Results"]
    return {
        **report,
        "components": len(sbom["components"]),
        "allScanFindings": sum(len(r.get("Vulnerabilities", [])) for r in scan["Results"]),
        "scanner": read(ci / "scanner.json"),
        "npm": audit,
    }


def smoke(ci, local, revision):
    build = (ci / "container-build.log").read_text()
    stats = {k: int(n) for k, n in re.findall(r"ℹ (\w+) (\d+)\n", build)}
    assert stats["pass"] == stats["tests"] == build.count("✔ ") > 0
    assert stats["tests"] == (local / "node.txt").read_text().count("✔ ")
    assert not any(stats[k] for k in ["fail", "cancelled", "skipped", "todo"])
    assert (ci / "inspector.log").read_text().strip() == (
        local / "inspector.txt"
    ).read_text().strip()
    assert f"phase 1 revision {revision} health true" in (ci / "startup.log").read_text()
    for n in [2, 3]:
        assert f"phase {n} revision {revision} health true" in (ci / "restart.log").read_text()
    log = (ci / "release-smoke.log").read_text()
    rejected = log.split("twiggy-image.tar.gz: OK", 1)[0].splitlines()
    assert len(set(rejected)) == 18 and all(s.startswith("PASS ") for s in rejected)
    assert "PASS verified package checksums, loaded Docker image ID" in log
    for phase in ["seed", "restart", "replacement", "restore"]:
        assert log.count("Clean Compose package verified phase " + phase) == 1
        assert f"PASS Inspector package {phase} one matching order, saved plan, cleared cart" in log
    safety = read(ci / "browser-safety.json")
    assert len(safety) == len({x["name"] for x in safety}) == 44
    assert all(x["status"] == "PASS" for x in safety)
    rows = [json.loads(line) for line in (ci / "screen-states.jsonl").read_text().splitlines()]
    summary = rows.pop()
    scans = [x["axeByWidth"] for x in rows if "axeByWidth" in x]
    assert summary == {
        "status": "PASS",
        "events": len(rows),
        "screens": len(scans),
        "axeViolations": 0,
        "pageErrors": 0,
    }
    assert all(x["screen"] and x["assertions"] for x in rows)
    assert scans and all(s == {"320": 0, "390": 0, "1280": 0} for s in scans)
    assert revision in (ci / "SCREEN_STATES.md").read_text()
    return {
        "node": stats,
        "startupRejections": len(rejected),
        "browserSafety": len(safety),
        "observations": len(rows),
        "layouts": len(scans),
        "axeScans": sum(map(len, scans)),
    }


def package(folder, ci, revision, image):
    assert (folder / "SHA256SUMS").read_bytes() == (ci / "release-SHA256SUMS").read_bytes()
    expected, name = (ci / "release-SHA256SUMS").read_text().split()
    assert name == "./twiggy-" + revision[:12] + ".tar.gz"
    assert expected == digest(folder / name)
    log = (folder / "linux.log").read_text()
    assert log.count("PASS release archive SHA-256 " + expected) == 2
    layers = re.findall(r"(\d+) ordered layer digests " + re.escape(image), log)
    assert len(layers) == 2 and layers[0] == layers[1]
    assert "PASS independent SQLite plan, owner, total, one receipt, cleared cart" in log
    assert "PASS independently selected MCP tools" in log
    for width in (320, 390, 1280):
        assert (
            log.count(
                f"PASS packaged browser {width} venue and total exclusions, reload, no cart, approval or order"
            )
            == 1
        )
    assert (
        log.count(
            "PASS packaged browser tightened approval denied, keyboard consent, one isolated ₹544 receipt, reloaded history"
        )
        == 1
    )
    for phase in ("seed", "restart", "replacement", "restore"):
        assert (
            log.count("PASS isolated Linux filesystem " + phase + " two owners and clean shutdown")
            == 1
        )
    for stage, n in [
        ("before-backup", 0),
        ("first-erasure", 1),
        ("published-copy", 1),
        ("restart", 1),
        ("offline-erasure", 2),
        ("replacement", 2),
        ("restore", 2),
    ]:
        assert f"PASS packaged preference isolation {stage} erased {n} receipts 2" in log
    inspected = read(folder / "layers.json")
    assert inspected["imageId"] == image
    assert not inspected["findings"] and inspected["counts"]["layers"] == int(layers[0])
    return {
        "name": name,
        "sha256": expected,
        "rawLayerScan": inspected["counts"],
        "browser": {"widths": [320, 390, 1280], "confirmed": 1, "receiptTotal": 544},
        "reviewedMarkers": inspected["reviewed"],
    }


def verify(folder, revision):
    assert re.fullmatch(r"[0-9a-f]{40}", revision)
    ci = folder / "ci/verification-evidence"
    local = folder / "summary/local"
    run = actions(folder, revision)
    gate = benchmark(ci, local, revision)
    scan = security(ci, folder / "ci/integrity-evidence", gate)
    return {
        "revision": revision,
        "actions": run,
        "security": scan,
        "evaluation": {
            key: gate[key]
            for key in ["run", "configuration", "passed", "failed", "contract", "instance"]
        },
        "tests": smoke(ci, local, revision),
        "recovery": recovery(folder, revision),
        "package": package(folder, ci, revision, scan["imageId"]),
        "digests": {
            str(f.relative_to(folder)): "sha256:" + digest(f)
            for f in sorted((folder / "ci").rglob("*"))
            if f.is_file()
        },
    }


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("revision")
    args = parser.parse_args()
    print(json.dumps(verify(args.folder, args.revision), indent=2))
