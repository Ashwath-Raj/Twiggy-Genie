#!/usr/bin/env bash
# Run inside an extracted candidate after checking the external tarball digest.
set -euo pipefail
cd -- "$(dirname -- "$0")"
sha256sum --strict --check SHA256SUMS
python3 - <<'PY'
from pathlib import Path
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile

def read(name):
    return json.loads(Path(name).read_text(encoding='utf-8'))

def require(valid, name):
    if not valid:
        sys.exit("Package verification failed for " + name)

def verify_loaded_identity(loaded, expected):
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", expected), "configuration digest")
    if loaded["Id"] == expected:
        return

    # The containerd image store reports the OCI manifest ID. Authenticate the
    # corresponding manifest from the already checksummed image archive.
    descriptor = loaded.get("Descriptor") or {}
    manifest_id = descriptor.get("digest", "")
    media_type = descriptor.get("mediaType")
    require(
        loaded["Id"] == manifest_id
        and re.fullmatch(r"sha256:[0-9a-f]{64}", manifest_id)
        and media_type in (
            "application/vnd.oci.image.manifest.v1+json",
            "application/vnd.docker.distribution.manifest.v2+json",
        ),
        "loaded Docker image ID",
    )
    blob = "blobs/sha256/" + manifest_id.removeprefix("sha256:")
    with tarfile.open("twiggy-image.tar.gz", mode="r|gz") as archive:
        for entry in archive:
            if entry.name.removeprefix("./") != blob:
                continue
            require(
                entry.isfile() and 0 < entry.size <= 128 * 1024
                and descriptor.get("size") == entry.size,
                "packaged image manifest",
            )
            data = archive.extractfile(entry).read()
            require("sha256:" + hashlib.sha256(data).hexdigest() == manifest_id, "manifest digest")
            manifest = json.loads(data)
            require(
                manifest.get("schemaVersion") == 2
                and manifest.get("mediaType") == media_type
                and manifest.get("config", {}).get("digest") == expected,
                "manifest configuration digest",
            )
            return
    require(False, "manifest in the verified image archive")

build = read("build.json")
release = read("preflight.json")
scan = read("vulnerabilities.json")
reference = build["image"]
require(os.environ.get("TWIGGY_IMAGE", reference) == reference, "image override")
require("TWIGGY_IMAGE="+reference in Path(".env").read_text().splitlines(), "image name")
[loaded] = json.loads(subprocess.check_output(["docker", "image", "inspect", reference]))
require(build["imageId"] == release["security"]["imageId"] == scan["Metadata"]["ImageID"], "recorded image configuration")
require(loaded["Os"] + "/" + loaded["Architecture"] == build["platform"], "loaded image platform")
verify_loaded_identity(loaded, build["imageId"])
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
