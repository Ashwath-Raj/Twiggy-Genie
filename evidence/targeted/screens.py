"""Verify the observed UI inventory against this checkout, then render its evidence table."""

import argparse
import json
import re
from hashlib import sha256
from pathlib import Path

# Every responsive observation has one stable navigation target. These names
# describe actual browser assertions. A tab title alone is insufficient proof.
panels = {
    "home": ["Storefront", "Chat and checkout", "Interrupted selection"],
    "tools": ["Shopper tools"],
    "discover": ["Food discovery", "Menu scan review", "Reviewed price mapping"],
    "planning": [
        "Meal plans",
        "Meal substitution",
        "Saved meal plan",
        "Schedule editor",
        "Scheduled drafts",
        "Shared groups",
        "Group editor",
        "Spending",
    ],
    "control": [
        "Workflows",
        "Experiments",
        "Knowledge graph",
        "Model registry",
        "Operator Bench",
        "Operator memory",
        "Policy decisions",
        "Retrieval explorer",
        "Storage and recovery",
        "Catalogue intake",
        "Catalogue version detail",
        "Bench comparison",
    ],
    "operations": ["Restaurant operations", "Restaurant hours and activity"],
    "memory": ["Preference memory"],
    "simulation": ["Digital twin", "Scenario editor", "Saved scenarios"],
    "recommendations": ["Meal recommendations"],
    "cart": ["Cart", "Cart and proposals", "Cart price limits", "Blocked cart"],
    "login": ["Account registration", "Account sign in", "Account recovery"],
    "profile": ["Preferences"],
    "orders": ["Order history", "Receipt and order timeline"],
    "saved": ["Saved dishes", "Saved dish after reload"],
    "detail": ["Dish details"],
    "menu": ["Restaurant menu"],
    "filters": ["Filters"],
    "bench": ["Genie Bench"],
    "all": ["Explore dishes"],
    "restaurants": ["Restaurants"],
    "group": ["Group invitation"],
}
widths = [320, 390, 1280]


def inventory():
    main = Path("web/main.tsx").read_text()
    declaration = main.split("type Panel =", 1)[1].split("type Turn", 1)[0]
    names = re.findall(r"'([^']+)'", declaration)
    assert set(names) == set(panels) - {"home"} and len(names) == len(set(names)), names
    planning = (
        Path("web/Planning.tsx")
        .read_text()
        .split("export type PlanningTab =", 1)[1]
        .splitlines()[0]
    )
    tabs = set(re.findall(r"'([^']+)'", planning))
    assert len(tabs) == 4 and tabs <= set(panels["planning"])
    control = Path("web/Control.tsx").read_text().split("const views = {", 1)[1].split("}", 1)[0]
    views = set(re.findall(r": '([^']+)'", control))
    mapping = {"My memory": "Operator memory", "Evaluation centre": "Operator Bench"}
    assert len(views) == 9 and {mapping.get(v, v) for v in views} <= set(panels["control"])
    reads = {}
    for path in sorted(Path("web").rglob("*.tsx")):
        if path.name == "ReadStatus.tsx":
            continue
        text = path.read_text()
        calls = list(re.finditer(r"\buseRead(?:<|\()", text))
        assert len(calls) == len(re.findall(r"\buseRead\b", text)) - int(
            "import { useRead" in text
        ), path
        for call in calls:
            m = re.match(
                r"useRead(?:<.*?>)?\(.{1,230}?,\s*'([a-z ]+)'",
                text[call.start() : call.start() + 1200],
                re.DOTALL,
            )
            assert m and m[1] not in reads, (path, text[call.start() : call.start() + 70])
            reads[m[1]] = str(path) + "#L" + str(text.count("\n", 0, call.start()) + 1)
    assert len(reads) == 36, reads
    return names, views, tabs, reads


def validate(log, revision, output):
    if not __debug__ or not re.fullmatch("[a-f0-9]{40}", revision):
        raise ValueError("Use the complete tested revision with normal Python assertions")
    names, views, tabs, reads = inventory()
    rows = [json.loads(s) for s in log.read_text().splitlines()]
    final = rows.pop()
    observed = {s["screen"]: s for s in rows if "widths" in s}
    expected = {name: key for key, values in panels.items() for name in values}
    assert set(observed) == set(expected), (
        set(expected) - set(observed),
        set(observed) - set(expected),
    )
    assert final == {
        "status": "PASS",
        "events": len(rows),
        "screens": len(observed),
        "axeViolations": 0,
        "pageErrors": 0,
    }
    assert len(observed) == sum("widths" in row for row in rows)
    for name, record in observed.items():
        assert record["widths"] == widths and record["axeByWidth"] == {str(w): 0 for w in widths}, (
            name
        )
        assert record["axeViolations"] == 0 and record["assertions"]
        assert record["keyboard"] == ("page" if expected[name] == "home" else "Tab"), name
    origin = {
        **reads,
        "saved scan list": "web/MenuDrafts.tsx",
        "saved scan detail": "web/MenuDrafts.tsx",
        "your account": "web/main.tsx",
    }
    recovered = {s["screen"]: s for s in rows if "HTTP 200" in s["assertions"]}
    assert set(recovered) == set(origin), set(recovered) ^ set(origin)
    denied = set()
    for name, entry in recovered.items():
        cases = set(entry["assertions"])
        assert {"loading", "keyboard retry", "success", "HTTP 200"} <= cases and cases & {
            "503",
            "actual 403",
        }
        if "actual 403" in cases:
            denied.add(name)
    assert denied == {"operator records", "restaurant operations", "scenario reports"}, denied
    assert "actual foreign investigation 404" in observed["Workflows"]["assertions"]
    submissions = {
        s["screen"]
        for s in rows
        if "manual resubmit" in s["assertions"] and "pending disabled" in s["assertions"]
    }
    assert submissions == {
        "Save preferences",
        "Find dishes",
        "Find recommendations",
        "Run comparison",
        "Inspect candidates",
        "Search graph",
    }
    assert {"committed response dropped", "reloaded", "identical retry key", "one plan"} <= set(
        observed["Saved meal plan"]["assertions"]
    )
    lines = [
        "# Browser observations for " + revision,
        "",
        f"The checked source declares {len(names)} panels, {len(tabs)} planner tabs and {len(views)} Control Room views. The browser recorded {len(rows)} observations across {len(observed)} layout states including the home page. Each passed the document and dialog width checks and axe at 320, 390 and 1280 pixels. No uncaught page errors occurred.",
        "",
        f"The browser recovered all {len(reads)} useRead calls plus three manual reads by keyboard. A disposable service account without privileges returned the three 403 responses. The other failures used controlled 503 responses. Every retry reached the real server. Six submissions were separately retried after an injected failure. A dropped response after a successful plan write was retried across reload.",
        "",
        "Each line below states what was actually asserted. A listed layout received all three viewport checks. Error notifications and transient states received the named behavioural assertions only. A successful axe run covers tagged automated rules. Human assistive technology and physical mobile devices remain unqualified.",
        "",
        "Raw log SHA-256 \x60" + sha256(log.read_bytes()).hexdigest() + "\x60.",
        "",
        "| Panel or read source | Screen | Observations | Layout and axe |",
        "|---|---|---|---|",
    ]
    for row in rows:
        name = row["screen"]
        source = origin.get(name, expected.get(name, "Action"))
        summary = ", ".join(row["assertions"])
        layout = ("Three widths · " + row["keyboard"]) if "widths" in row else "Behaviour only"
        lines.append(f"| {source} | {name} | {summary} | {layout} |")
    output.write_text("\n".join(lines) + "\n")
    print(
        "PASS",
        len(names),
        "panels",
        len(observed),
        "layouts",
        len(observed) * len(widths),
        "axe scans",
        len(recovered),
        "recovered reads",
        len(rows),
        "observations",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("log", type=Path)
    parser.add_argument("revision")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    validate(args.log, args.revision, args.output)
