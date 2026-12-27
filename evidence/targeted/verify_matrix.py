"""Join independently captured C-05 results, verify completeness and write a per-operation report.

Run from the matching source tree. Do not use Python -O. CI is a separate
process-boundary measurement. It does not replace any local SQL observation.
"""

import argparse
import json
import re
from collections import Counter
from hashlib import sha256
from pathlib import Path


def rows(file):
    return [json.loads(line) for line in file.read_text().splitlines()]


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def check(directory, rev, ci):
    if not __debug__:
        raise RuntimeError("Assertions must remain enabled")
    assert re.fullmatch("[a-f0-9]{40}", rev)
    declarations = Path("tests/mutation-contract.test.ts").read_text()
    routes = [
        item
        for group in re.findall(r"\bkeyed: \[([^]]+)\]", declarations)
        for item in re.findall(r"'([^']+)'", group)
    ]
    assert len(routes) == len(set(routes)) == 66
    effects = rows(directory / "effects.jsonl")
    first = rows(directory / "first.jsonl")
    points = {"after-committed", "before-receipt", "before-committed"}
    reserved = {"before-reserved", "after-reserved", "before-job-result"}
    checks = {(r["i"], r["point"]): r for r in effects}
    assert len(checks) == len(effects) == 216
    assert set(checks) == {
        (i, p) for i in range(66) for p in (points | reserved if i < 6 else points)
    }
    assert Counter(r["expected"] for r in effects) == {
        "absent": 132,
        "reserved": 18,
        "committed": 66,
    }
    assert len(first) == 66 and {r["i"] for r in first} == set(range(66))
    if ci:
        remote = rows(ci)
        assert {(r["i"], r["point"]) for r in remote} == checks.keys() and len(remote) == 216
        for r in remote:
            local = checks[r["i"], r["point"]]
            assert r["build"] == rev and r["pass"] and r["signal"] == "SIGKILL"
            assert all(r[f] == local[f] for f in ("expected", "route"))
        print("PASS 216 matching CI process boundaries on", rev)
    vectors = []
    snapshots = 0
    for r in effects:
        assert r["build"] == rev and r["route"] == routes[r["i"]]
        assert all(r[f] for f in ("stable", "prior", "passed", "effect", "injected", "raceValid"))
        state = (
            "committed"
            if r["point"] == "after-committed"
            else (
                "reserved"
                if r["i"] < 6
                and r["point"] in ("before-committed", "after-reserved", "before-job-result")
                else "absent"
            )
        )
        assert r["expected"] == state and r["ready"] == ["ready " + state] * 2
        assert len(r["race"]) == 2 and len(r["stages"]) == 2 and len(r["audits"]) == 4
        final = "reserved" if state == "reserved" else "committed"
        assert [a["receipt"] for a in r["audits"]] == [state, final, final, final]
        previous = None
        for stage, a in enumerate(r["audits"]):
            assert a["ownerChecked"] and a["business"]["tables"] >= 99 and a["business"]["checks"]
            scope = a["business"]["scope"]
            ledger = scope if scope.endswith("_requests") else "mutation_receipts"
            assert a["business"]["delta"].get(ledger) == (
                None if a["receipt"] == "absent" else [1, 0]
            )
            if a["receipt"] == "committed":
                assert a["domainAssertion"] == "committed-values"
                assert "exact normalized request signature and expiry" in a["business"]["checks"]
            if r["i"] in (0, 2, 3):
                # These three asynchronous jobs publish inputs on the way to
                # completion. Early and late uncertain reservations differ.
                installed = r["point"] in (
                    "after-committed",
                    "before-committed",
                    "before-job-result",
                ) or (stage > 0 and state == "absent")
                if r["i"] == 2:
                    assert r["counts"][0] == 0 and r["counts"][stage + 1] == int(installed)
                    projection = a["business"]["projection"]
                    if installed:
                        assert projection["families"] == 46 and projection["dimensions"] == 384
                        assert re.fullmatch("[a-f0-9]{64}", projection["digest"])
                        vectors.append(projection["digest"])
                    else:
                        assert projection is None
                else:
                    assert a["business"]["delta"].get("catalogue_snapshots") == (
                        [1, 0] if installed else None
                    )
                    snapshots += int(installed)
                    if installed:
                        assert (
                            "immutable snapshot of all seven prior catalogue tables and food evidence"
                            in a["business"]["checks"]
                        )
            if stage:
                current = {k: v for k, v in a.items() if k != "telemetry"}
                if previous is not None:
                    assert current == previous
                previous = current
            t = a["telemetry"]
            assert t["policy"] == sum(t["operations"].values()) and t["traces"] == sum(
                t["statuses"].values()
            )
            if stage >= 2:
                s = r["stages"][stage - 2]
                assert s["pass"] and s["unrelatedUnchanged"] and not s["delta"]
                assert s["expired"] == s["revoked"] == s["unauthorized"] == 401
                protected = r["i"] in {
                    0,
                    1,
                    2,
                    3,
                    14,
                    15,
                    16,
                    17,
                    18,
                    19,
                    20,
                    21,
                    22,
                    31,
                    32,
                    33,
                    34,
                    35,
                    36,
                    37,
                    38,
                    39,
                    55,
                }
                assert s["roleDenied"] == (403 if protected else None)
                # Only handlers with in-route authorization have a route pattern
                # by the time the response finishes. Others stop in middleware.
                assert t["traces"] - r["audits"][stage - 1]["telemetry"]["traces"] == 4 + int(
                    r["i"] in {0, 1, 21, 22, 55}
                )
                assert t["operations"].get("authorization", 0) == (stage - 1) * (
                    3 + int(s["roleDenied"] == 403)
                )
    assert len(vectors) == 18 and len(set(vectors)) == 1 and snapshots == 36
    observed = set()
    for row in (directory / "publication.log").read_text().splitlines():
        assert row.startswith("PASS ") and "46 families, matching full vectors" in row
        assert row.split()[-1] == vectors[0] and row.split()[1] not in observed
        observed.add(row.split()[1])
    assert observed == {"before-move", "after-move", "before-install", "after-install"}
    counts = {
        "revision": rev,
        "operations": 66,
        "HTTP": 57,
        "MCP": 9,
        "firstCommits": len(first),
        "crashBoundaries": len(effects),
        "competingRequests": sum(len(r["race"]) for r in effects),
        "storedObservations": sum(len(r["audits"]) for r in effects),
        "roleDenials": sum(s["roleDenied"] == 403 for r in effects for s in r["stages"]),
        "invalidSessions": 3 * sum(len(r["stages"]) for r in effects),
        "publications": len(observed),
        "vectorDigest": vectors[0],
        "vectorObservations": len(vectors),
        "catalogueObservations": snapshots,
        "sha256": {
            f: digest(directory / f) for f in ["first.jsonl", "effects.jsonl", "publication.log"]
        },
    }
    if ci:
        counts["ciMatrixSha256"] = digest(ci)
    restricted = directory / "policy.jsonl"
    assert restricted.is_file(), "Missing restricted HTTP and MCP placement controls"
    variants = rows(restricted)
    expected = {
        (i, point)
        for i in (28, 58)
        for point in ("first", "before-receipt", "before-committed", "after-committed")
    }
    assert len(variants) == 8 and {(v["i"], v["point"]) for v in variants} == expected
    for v in variants:
        assert v["build"] == rev and v["passed"] and v["budget"] == 135 and v["receiptTotal"] == 92
        assert v["perItemPrice"] == 115
        assert (
            v["diet"] == "veg"
            and v["allergens"] == ["dairy", "egg", "soy"]
            and v["unresolved"] is False
        )
        assert v["states"] == (
            ["committed"]
            if v["point"] == "first"
            else ["absent" if v["point"].startswith("before-") else "committed"] + ["committed"] * 3
        )
    counts["restrictedFirstCommits"] = 2
    counts["restrictedCrashBoundaries"] = 6
    counts["restrictedObservations"] = sum(len(v["states"]) for v in variants)
    counts["sha256"]["policy.jsonl"] = digest(restricted)
    lines = [
        "# Keyed operation recovery",
        "",
        rev,
        "",
        "Each first commit came from a separate process. The four observations for each fault cover termination, two competing callers, another retry and another restart. The first-commit column counts inserted and removed row images. Replacing a row counts in both directions. The full recovery column includes the asynchronous results after restart. Per-request policy and trace events are checked separately from once-only effects.",
        "",
        "The reader compares every logical SQLite table with its prior snapshot. It excludes internal full-text index tables, checks the logical index, and accounts separately for the deliberately created test identities. Durations, generated IDs and timestamps are checked by constraints and joins. These results describe the specific inputs exercised.",
        "",
        "The Bench and experiment jobs had complete catalogue copies at 36 of 48 observations. The other 12 required no copy. The index was present at 18 of 24 observations. Every installed copy matched all 46 documents and their 384-dimensional vectors, including late crashes before the receipt. The four directory swaps matched the same digest. Independent first commits are recorded separately.",
        "",
        "| # | Operation | Cases passed | First commit (+/−) | Additional recovered effects | Operation-specific checks |",
        "|---|---|---:|---|---|---|",
    ]
    for item in sorted(first, key=lambda r: r["i"]):
        i = item["i"]
        link = checks[i, "after-committed"]
        assert (
            item["build"] == rev
            and item["first"]
            and item["ownership"]
            and item["route"] == link["route"]
        )
        assert item["audit"] == link["audits"][0], i
        initial = item["audit"]["business"]
        settled = link["audits"][-1]["business"]

        def delta(table):
            return ", ".join(f"{k} +{a}/−{b}" for k, (a, b) in sorted(table.items()))

        added = {k: v for k, v in settled["delta"].items() if initial["delta"].get(k) != v}
        assertions = list(dict.fromkeys(initial["checks"][2:] + settled["checks"][2:]))
        assert assertions
        count = sum(r["i"] == i for r in effects)
        lines.append(
            f"| {i} | {item['route']} | {count}/{count} | {delta(initial['delta'])} | {delta(added) or 'None'} | {', '.join(assertions)} |"
        )
    lines.extend(
        [
            "",
            "## Additional checkout controls",
            "",
            "These controls repeat HTTP operation 28 and MCP operation 58 with a second set of preconditions. They do not increase the count of distinct operations. Both independent first placements and all six boundaries passed. The complete preview fingerprint, ₹92 receipt, ₹135 total cap, ₹115 unit cap, vegetarian restriction, combined dairy, egg and soy exclusions, resolved status, destination, original cart lines, consumed ticket, account version and removal of the temporary order policy were checked against separate prior rows. The two first commits and four snapshots at each additional boundary give 26 further observations.",
        ]
    )
    (directory / "MATRIX.md").write_text("\n".join(lines) + "\n")
    (directory / "matrix-summary.json").write_text(json.dumps(counts, indent=2) + "\n")
    print("PASS", json.dumps(counts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("revision")
    parser.add_argument("--ci", type=Path)
    args = parser.parse_args()
    check(args.directory, args.revision, args.ci)
