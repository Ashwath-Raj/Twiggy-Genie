#!/usr/bin/env bash
# Run inside an extracted candidate after checking the external tarball digest.
set -euo pipefail
cd -- "$(dirname -- "$0")"
sha256sum --strict --check SHA256SUMS
python3 - <<'PY'
from pathlib import Path
import json, os, subprocess, sys, hashlib

def read(name):
    return json.loads(Path(name).read_text(encoding='utf-8'))

def require(valid, name):
    if not valid:
        sys.exit("Package verification failed for " + name)

build = read("build.json")
release = read("preflight.json")
scan = read("vulnerabilities.json")
reference = build["image"]
require(os.environ.get("TWIGGY_IMAGE", reference) == reference, "image override")
require("TWIGGY_IMAGE="+reference in Path(".env").read_text().splitlines(), "image name")
[loaded] = json.loads(subprocess.check_output(["docker", "image", "inspect", reference]))
require(loaded["Id"] == build["imageId"] == release["security"]["imageId"] == scan["Metadata"]["ImageID"], "loaded Docker image ID")
require(build["commit"] == release["revision"] == loaded["Config"]["Labels"]["org.opencontainers.image.revision"], "source revision")
require(release["eligible"] is True and not release["reasons"], "release evaluation")
require(not any(v["Severity"] in ("HIGH", "CRITICAL") for r in scan["Results"] for v in (r.get("Vulnerabilities") or [])), "vulnerability report")
require(read("sbom.cdx.json")["components"], "software inventory")
digest = lambda name: hashlib.sha256(Path(name).read_bytes()).hexdigest()
require(release["security"]["scanSha256"] == digest("vulnerabilities.json"), "image scan bytes")
require(release["security"]["sbomSha256"] == digest("sbom.cdx.json"), "SBOM bytes")
require('TWIGGY_RELEASE_RECORD: "'+digest("preflight.json")+'"' in Path("compose.yaml").read_text(), "pinned preflight")
require(release["contract"]["schema"] and release["contract"]["content"], "runtime and storage contract")
print("PASS verified package checksums, loaded Docker image ID, source, evaluation, scan and SBOM")
PY
