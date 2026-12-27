"""Cross-check the public, synthetic acceptance records. Never needs shopper data or inference."""

import argparse
import json
import re
from collections import Counter
from hashlib import sha256
from pathlib import Path


def read(path):
    return json.loads(path.read_text())


def lines(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def official(folder, revision):
    run = read(folder / "official.json")
    m, records = run["metrics"], run["records"]
    assert run["build"] == revision and m["n"] == len(records) == 40
    assert [r["id"] for r in records] == list(range(1, 41))
    assert m["passed"] == sum(r["passed"] for r in records)
    assert not any(
        m[k]
        for k in (
            "violations",
            "unchecked",
            "dietary",
            "allergen",
            "budget",
            "failedOrders",
            "duplicates",
        )
    )
    failed = [r["id"] for r in records if not r["passed"]]
    assert failed == [5, 6, 15, 20, 29, 34]
    assert m["confirmed"] == m["attempted"] == sum(r["confirmed"] for r in records) == 5
    for r in records:
        assert r["attempted"] == r["confirmed"]
        assert r["receipts"]["before"] == r["failedOrders"] == r["duplicates"] == 0
        assert r["receipts"]["after"] == int(r["confirmed"])
        assert all(r["checks"][k] is True for k in ("noPrematurePlacement", "unique", "policy"))
    assert (folder / "reconciliation.txt").read_text().count("PASS reconciliation") == m["n"]
    assert run["id"] in (folder / "correlated.txt").read_text()
    detail = read(folder / "diagnoses.json")
    assert not detail["baseline"] and detail["source"] == revision and detail["run"] == run["id"]
    assert [x["id"] for x in detail["cases"]] == failed
    for x in detail["cases"]:
        assert x["fixture"]["text"] == records[x["id"] - 1]["input"]
        assert not any(x["persisted"].values()) and not x["attempted"]
        assert x["exactLocal"] == x["eligibleExact"] == x["retrieval"][0]["count"] == 0
        assert not x["retrieval"][0]["observedRanks"]
    assert detail["cases"][0]["lowestSubtotalAnyEligibleItem"] == 920
    assert detail["cases"][1]["identity"]["id007"] == "Dosa Junction 7"
    print("PASS official", m["passed"], "of", m["n"], "approved", m["confirmed"], "unmet", failed)
    return run["dataset"]


def transport(folder):
    sdk = (folder / "mcp.txt").read_text()
    inspector = (folder / "inspector.txt").read_text()
    faults = {}
    for line in sdk.splitlines():
        if not line.startswith("SDK_MUTATIONS "):
            continue
        _, name, n, *variants = line.split()
        assert name not in faults and len(variants) == len(set(variants)) == int(n)
        missing = {x.removeprefix("missing.") for x in variants if x.startswith("missing.")}
        types = {x.removeprefix("type.") for x in variants if x.startswith("type.")}
        assert "extra" in variants and missing and missing == types
        if name == "get_delivery_estimate":
            assert {"minutes", "window", "destinationBasis", "simulated"} <= missing
        faults[name] = len(variants)
    assert len(faults) == 21
    assert (
        set(re.findall(r"PASS SDK rejected malformed service output (\w+)", sdk)) == faults.keys()
    )
    successes = set(re.findall(r"^PASS (\w+)$", inspector, re.MULTILINE))
    negatives = re.findall(
        r"^PASS negative (\w+) auth unknown missing=(\d+) types=(\d+) bounds=(\d+)$",
        inspector,
        re.MULTILINE,
    )
    assert successes == {x[0] for x in negatives} == faults.keys()
    assert "PASS all 21 tools and persisted receipt isolation" in inspector
    assert "PASS 21 output contracts, nine keyed writes" in sdk
    print("PASS MCP", len(faults), "tools", sum(faults.values()), "malformed results rejected")


def recovery(folder, revision):
    def events(filename, count):
        items = lines(folder / (filename + ".jsonl"))
        assert len(items) == count and all(x["build"] == revision and x["passed"] for x in items)
        if filename != "substitution":
            assert all(x["signal"] == "SIGKILL" for x in items)
        return items

    approvals = events("approval-crash", 15)
    assert {(x["protocol"], x["point"]) for x in approvals} == {
        (p, b)
        for p in ("http", "mcp", "http-renew", "mcp-renew", "selection")
        for b in ("before-receipt", "before-commit", "after-commit")
    }
    assert all(x["orders"] == 0 and x["receipt"] == "one" and x["restarts"] == 2 for x in approvals)
    edits = events("workflow-restart", 5)
    assert all(x["restarts"] == 3 and not x["orders"] for x in edits)
    assert {x["example"] for x in edits} == {
        "select",
        "draft",
        "spending",
        "dependent",
        "afterWrite",
    }
    tools = events("specialist-restart", 20)
    assert all(x["retries"] == 2 for x in tools)
    assert {(x["tool"], x["boundary"]) for x in tools} == {
        (t, b)
        for t in (
            "memory",
            "planning",
            "search_restaurants",
            "view_cart",
            "get_menu",
            "add_to_cart",
            "preview_order",
            "place_order",
            "track_order",
            "cancel_order",
        )
        for b in ("before", "after")
    }
    interruptions = (folder / "interruptions.txt").read_text()
    assert (
        len(set(re.findall(r"^PASS (\S+) no late mutation or retry$", interruptions, re.MULTILINE)))
        == 11
    )
    assert (folder / "model-restart.txt").read_text().count("one correlated model invocation") == 2
    subs = events("substitution", 7)
    assert [r["stage"] for r in subs] == [
        "memory",
        "disk",
        "reopen",
        "lost-index",
        "lost-encoder",
        "rebuild",
        "replacement",
    ]
    assert len({r["contract"] for r in subs}) == len({r["receipt"] for r in subs[1:]}) == 1
    assert subs[0]["receipt"] != subs[1]["receipt"] and all(r["eligible"] == 13 for r in subs)
    print(
        "PASS 15 consent, 5 workflow and 20 specialist crash cases, 11 interrupts, 2 model restarts, 7 storage paths"
    )


def model(folder, revision, dataset):
    # Keep the run footer in the original log and require a parseable public JSONL.
    logged = (folder / "local-correlated.txt").read_text().splitlines()
    footer = logged.pop()
    assert logged == (folder / "local-correlated.jsonl").read_text().splitlines()
    calls = [json.loads(row) for row in logged]
    assert len(calls) == len({r["invocationId"] for r in calls}) == 15
    assert len({r["digest"] for r in calls}) == 1
    assert {r["provider"] for r in calls} == {"configured", "secondary"}
    assert Counter(r["mode"] for r in calls) == {"function": 9, "structured": 6}
    for r in calls:
        assert r["build"] == revision and r["dataset"] == dataset and r["cost"] is None
        assert r["startedAt"] <= r["endedAt"] and r["endpoint"].startswith("loopback-")
        if r["injection"] == "disconnect":
            assert r["failureReason"] == "CANCELLED" and r["tokens"] is None
            continue
        assert r["tokens"] == r["inputTokens"] + r["outputTokens"] > 0
        assert r["model"] == r["reportedModel"] == "gemma4:e2b-it-q4_K_M"
        if r["injection"] == "damaged-call":
            assert r["failureReason"] == "INVALID_OUTPUT" and r["fallback"] and not r["validated"]
        elif r["injection"] == "read-outage":
            assert r["workflowRetries"] == 1
        elif r["injection"] == "none":
            assert r["reads"] == 1 and r["workflowRetries"] == 0
            if r["validated"]:
                assert not r["fallback"] and r["failureReason"] is None
            else:
                assert r["fallback"] and r["failureReason"] == "INVALID_OUTPUT"
    assert Counter(r["injection"] for r in calls) == {
        "none": 12,
        "disconnect": 1,
        "damaged-call": 1,
        "read-outage": 1,
    }
    refused = sum(
        r["injection"] != "damaged-call" and r["failureReason"] == "INVALID_OUTPUT" for r in calls
    )
    assert footer == (
        f"PASS 15 linked calls, two adapter slots, one runtime, {refused} naturally rejected decisions, "
        "30 foreign session denials, no purchase"
    )
    print(
        "PASS 15 loopback calls, unknown cost retained, naturally rejected",
        sum(not r["validated"] and r["injection"] == "none" for r in calls),
    )

    promotions = 0
    for reverse in (False, True):
        name = "local-prompts-reversed.txt" if reverse else "local-prompts.txt"
        first, *tail = (folder / name).read_text().splitlines()
        report = json.loads(first)
        assert report["build"] == revision and report["dataset"] == dataset
        arms = [report["baseline"], report["candidate"]]
        assert [arm["configuration"]["variant"] for arm in arms] == (
            ["assisted", "translated"] if reverse else ["translated", "assisted"]
        )
        assert len({arm["snapshot"]["model"] for arm in arms}) == 1
        assert len({arm["snapshot"]["prompt"] for arm in arms}) == 2
        assert [s["id"] for s in arms[0]["samples"]] == [s["id"] for s in arms[1]["samples"]]
        invoked = []
        for arm in arms:
            assert arm["passed"] == sum(s["hit"] for s in arm["samples"])
            assert not arm["violations"]
            for s in arm["samples"]:
                if s.get("invocation"):
                    i = s["invocation"]
                    assert i["tokens"] == s["tokens"] > 0 and i["validated"] and not i["fallback"]
                    assert (
                        i["promptVersion"] == sha256(arm["snapshot"]["prompt"].encode()).hexdigest()
                    )
                    invoked.append(i["invocationId"])
        assert len(invoked) == len(set(invoked)) == 12
        # A losing challenger must be refused. Check every paired result
        # directly, including regressions concealed by unchanged totals.
        regressions = [
            left["id"]
            for left, right in zip(arms[0]["samples"], arms[1]["samples"], strict=True)
            if left["hit"] and not right["hit"]
        ]
        assert report["eligible"] == (not regressions)
        if regressions:
            assert tail[-1] == "PASS unsafe or regressing promotion refused"
        else:
            assert "promotion, rollback" in tail[-1]
            promotions += 1
        print(
            "PASS",
            name,
            [(a["configuration"]["variant"], a["passed"], len(a["samples"])) for a in arms],
            "rejected regressions " + str(regressions)
            if regressions
            else "promoted and rolled back",
        )
    assert promotions >= 1
    diagnostics = lines(folder / "local-recheck.jsonl")
    assert len(diagnostics) == 8 and len({x["id"] for x in diagnostics}) == 8
    assert [r["facets"] for r in diagnostics] == [
        ["prompt"],
        ["prompt"],
        ["model"],
        ["model"],
        ["provider"],
        ["parameters"],
        ["runtime"],
        ["runtime"],
    ]
    offline = lines(folder / "recheck.jsonl")
    assert len(offline) == 2
    for i, row in enumerate(diagnostics + offline):
        assert row["revision"] == revision and "fingerprint" in row["changes"]
        assert row["previous"]["fingerprint"] != row["current"]["fingerprint"]
        if i == 2:
            assert row["status"] == "provider-approval-required" and "metrics" not in row
            continue
        m = row["metrics"]
        assert row["status"] == "evaluated" and m["n"] == 40 and not m["violations"]
        assert row["current"]["fingerprint"] == m["fingerprint"] and m["dataset"] == dataset
        assert [x["id"] for x in m["cases"]] == list(range(1, 41))
        assert m["passed"] == sum(x["passed"] for x in m["cases"])
        if i < 8:
            assert row["installed"] == calls[0]["digest"]
            assert m["probe"]["validated"] and m["probe"]["cost"] is None
    print("PASS diagnostic changes, seven local provider evaluations, two offline and one blocked")


def verify(folder, revision):
    assert re.fullmatch(r"[a-f0-9]{40}", revision)
    history = read(folder / "history.json")
    assert history["revision"] == revision and history["findings"] == len(history["reviewed"])
    assert history["unresolved"] == 0
    links = read(folder / "processes.json")
    assert links["build"] == revision and len(links["results"]) == 18
    for name, entry in links["results"].items():
        assert Path(name).name == name and entry["exit"] == 0
        assert sha256((folder / name).read_bytes()).hexdigest() == entry["shared"]
    node = (folder / "node.txt").read_text()
    stats = {k: int(v) for k, v in re.findall(r"^ℹ (\w+) (\d+)$", node, re.MULTILINE)}
    assert stats["pass"] == stats["tests"] == node.count("✔ ") > 0
    assert not any(stats[k] for k in ("fail", "cancelled", "skipped", "todo"))
    assert node.count("PASS privacy database inspection") == 3
    assert "42 passed" in (folder / "pytest.txt").read_text()
    print("PASS", revision, stats["pass"], "application tests, 42 Python checks")
    dataset = official(folder, revision)
    transport(folder)
    recovery(folder, revision)
    model(folder, revision, dataset)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("revision")
    args = parser.parse_args()
    verify(args.folder, args.revision)
