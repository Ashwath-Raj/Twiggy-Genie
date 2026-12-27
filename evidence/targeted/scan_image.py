"""Check each regular file in every Docker image layer without logging matching values."""

import json
import re
import sys
import tarfile
from collections import Counter
from hashlib import sha256
from pathlib import Path, PurePosixPath
from tempfile import TemporaryFile

if not __debug__:
    raise RuntimeError("Assertions required")
image = Path(sys.argv[1])
patterns = {
    "bearer": rb"(?i)\bbearer[ \t]+[A-Za-z0-9_-]{32,}\b",
    "github-token": rb"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{45,})\b",
    "provider-secret": rb"\b(?:sk-[A-Za-z0-9_-]{32,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35})\b",
    "private-key-header": rb"-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----",
}
patterns = {name: re.compile(regex) for name, regex in patterns.items()}
counts = Counter()
findings = []
reviewed = []
scanned = set()
manifest = None

# Reconcile each previously investigated marker, never whole dependency trees.
# An update, additional rule, missing terminator or changed byte requires review.
libraries = {
    "node_modules/jose/dist/webapi/key/import.js": (
        "bc81b4854abd43d638b341c62218868da86db74f806e0975b4faeabc1870a4bd",
        1,
        b'"',
    ),
    "node_modules/onnxruntime-node/bin/napi-v6/linux/arm64/libonnxruntime.so.1": (
        "1f549d46250b005580b597f4164984aaf75b3bcb9f3aeb07c7f8a8fe60b23c76",
        4,
        b"\0",
    ),
    "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1": (
        "ffb75a925ba05e47b235bb66e3e3911714a80b328a9c9425539feb204aa32a23",
        4,
        b"\0",
    ),
}


def scan_member(content, path=None):
    found = set()
    previous = b""
    checksum = sha256()
    while chunk := content.read(256 * 1024):
        checksum.update(chunk)
        sample = previous + chunk
        for key, pattern in patterns.items():
            if key not in found and pattern.search(sample):
                found.add(key)
        previous = sample[-256:]
    local = path.removeprefix("app/") if path and path.startswith("app/") else None
    if found == {"private-key-header"} and local in libraries:
        expected, count, terminator = libraries[local]
        if checksum.hexdigest() != expected:
            return found
        source = Path(local).read_bytes()
        assert sha256(source).hexdigest() == expected
        markers = list(patterns["private-key-header"].finditer(source))
        assert len(markers) == count
        assert all(source.startswith(terminator, marker.end()) for marker in markers)
        reviewed.append(
            {
                "path": path,
                "sha256": expected,
                "headers": count,
                "observation": "Identical installed library. Every marker ends immediately with a closing quote or NUL.",
            }
        )
        found.remove("private-key-header")
    return found


with tarfile.open(image, mode="r|gz") as archive:
    for candidate in archive:
        if not candidate.isfile():
            continue
        counts["image_entries"] += 1
        member = archive.extractfile(candidate)
        with TemporaryFile() as intermediate:
            digest = sha256()
            path = candidate.name.removeprefix("./")
            while block := member.read(1024 * 1024):
                digest.update(block)
                intermediate.write(block)
            if path.startswith("blobs/sha256/"):
                assert path == "blobs/sha256/" + digest.hexdigest()
            if path == "manifest.json":
                assert manifest is None
                intermediate.seek(0)
                [manifest] = json.load(intermediate)
            intermediate.seek(0)
            prefix = intermediate.read(520)
            intermediate.seek(0)
            if not (prefix.startswith(b"\x1f\x8b") or prefix[257:262] == b"ustar"):
                found = scan_member(intermediate)
                if found:
                    findings.append({"path": candidate.name, "rules": sorted(found)})
                continue
            counts["layers"] += 1
            assert path not in scanned
            scanned.add(path)
            try:
                with tarfile.open(fileobj=intermediate, mode="r|*") as layer:
                    for entry in layer:
                        if not entry.isfile():
                            continue
                        name = str(PurePosixPath(entry.name.removeprefix("./")))
                        counts["regular_layer_files"] += 1
                        found = scan_member(layer.extractfile(entry), name)
                        if (
                            name in {"app/.env", "root/.npmrc", "home/node/.npmrc"}
                            or (
                                name.startswith(("app/", "data/"))
                                and name.endswith((".sqlite", ".sqlite-wal", ".sqlite-shm"))
                            )
                            or name.startswith(("root/.ssh/", "home/node/.ssh/"))
                        ):
                            found.add("private-path")
                        if found:
                            findings.append(
                                {"layer": candidate.name, "path": name, "rules": sorted(found)}
                            )
            except tarfile.ReadError as err:
                raise RuntimeError(f"Could not inspect layer {candidate.name}") from err
assert manifest and set(manifest["Layers"]) == scanned
assert counts["layers"] >= 5 and counts["regular_layer_files"] > 1000, counts
config = manifest["Config"].removeprefix("blobs/sha256/")
assert re.fullmatch("[0-9a-f]{64}", config)
print(
    json.dumps(
        {
            "imageId": "sha256:" + config,
            "counts": counts,
            "reviewed": reviewed,
            "findings": findings,
        },
        indent=2,
    )
)
sys.exit(1 if findings else 0)
