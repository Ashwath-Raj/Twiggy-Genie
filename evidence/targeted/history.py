"""Recheck every local ref in a bare mirror without checkout ignore rules.

Usage: python3 evidence/targeted/history.py /absolute/path/to/gitleaks
Run after installing both pinned speech models. Only locations and classifications
are retained. A new finding, missing object or changed test line fails the check.
"""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path


def git(*args):
    return subprocess.check_output(["git", *args])


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(hit):
    source, file, number = hit["Commit"], hit["File"], hit["StartLine"]
    assert hit["RuleID"] == "generic-api-key" and hit["EndLine"] == number
    text = git("show", source + ":" + file).decode()
    line = text.splitlines()[number - 1]
    if file == "scripts/voice-model.mjs" and source in {
        "a60a76c8fb467ed67a84e878e18f20cd03763fb9",
        "39fc453eff76805ae29c7cd08644c3114c248b2e",
    }:
        key, checksum = re.fullmatch(
            r"\s*'(tokenizer(?:_config)?\.json)': '([a-f0-9]{64})',", line
        ).groups()
        for name in ("voice-model", "voice-small"):
            assert digest((Path("var") / name / key).read_bytes()) == checksum
        return "Pinned " + key + " SHA-256 recomputed from both installed model trees"
    if (
        file == "evidence/skydive-ab93275/evidence/build-comparison.json"
        and source == "c109786be61faba1b5813f3102fbd71f51933299"
    ):
        report = json.loads(text)
        assert '"server/auth.ts"' in line
        assert report["files"]["server/auth.ts"] == digest(
            git("show", report["revision"] + ":server/auth.ts")
        )
        return "File digest recomputed from the recorded Git revision of server/auth.ts"
    if (
        file == "tests/bench-inspection.test.ts"
        and source == "5e862a5c39f22d1970d7844519c00acf7870e511"
    ):
        assert (
            digest(line.encode())
            == "20d624ab80e54138b5a66997761e009606ebc2cf5fa95c7522ccad8cf1261548"
        )
        assert "secretCanary =" in line and "findCanaries(wfEvents, [secretCanary])" in text
        return "Synthetic redaction canary used in policy assertions"
    if source == "d3a78b35c42e8cf0fc7efba259e2c413e0dd698a":
        if (
            file == "tests/commerce-extensions.test.ts"
            and digest(line.encode())
            == "b5dc542f532fab49a56b86eeac56bb082b528a7a545dede6a1f12869181fc154"
        ):
            # Check the independently pinned source line without copying the fixture.
            assert "'Idempotency-Key':" in line
            assert "fresh-placement" in line
            return "Placement idempotency fixture, no credential"
        if (
            file == "tests/run-crash-matrix.sh"
            and digest(line.encode())
            == "54851409a9b10ee7baddcabca79ac861e29f56a65425cba17d446f5752cbc745"
        ):
            assert line.count("=''") == 2
            return "Both provider credentials set to empty strings for offline tests"
    raise AssertionError((source, file, number, hit["RuleID"]))


def main(binary):
    assert __debug__ and git("rev-parse", "--is-shallow-repository").strip() == b"false"
    revision = git("rev-parse", "HEAD").decode().strip()
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        mirror = work / "candidate.git"
        git("clone", "--mirror", "--local", "--no-hardlinks", "--quiet", ".", str(mirror))
        commits = set(git("rev-list", "--all").split())
        assert commits == set(git("-C", str(mirror), "rev-list", "--all").split())
        assert revision.encode() in commits
        args = [
            "git",
            "--redact",
            "--ignore-gitleaks-allow",
            "--log-opts=--all --full-history --root -m",
            "--report-format=json",
            "--report-path=private.json",
            "candidate.git",
        ]
        result = subprocess.run(
            [binary, *args],
            cwd=work,
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        assert result.returncode in (0, 1)
        scanned = int(re.search(r"(\d+) commits scanned", result.stdout)[1])
        assert scanned == len(commits)
        hits = json.loads((work / "private.json").read_text())
        reviewed = [
            {
                "revision": h["Commit"],
                "file": h["File"],
                "line": h["StartLine"],
                "rule": h["RuleID"],
                "explanation": verify(h),
            }
            for h in hits
        ]
        print(
            json.dumps(
                {
                    "revision": revision,
                    "scanner": subprocess.check_output([binary, "version"], text=True).strip(),
                    "args": args,
                    "commits": scanned,
                    "findings": len(hits),
                    "reviewed": reviewed,
                    "unresolved": 0,
                },
                indent=2,
            )
        )


if __name__ == "__main__":
    if not __debug__:
        raise ValueError("Do not disable assertions")
    main(Path(sys.argv[1]).resolve())
