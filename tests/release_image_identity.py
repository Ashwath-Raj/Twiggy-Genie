"""Exercise the bundled verifier against classic and containerd inspect records."""

import gzip
import json
import os
import subprocess
import tarfile
import unittest
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/ci/verify-image.sh"
CONFIG = "sha256:" + "c" * 64
REVISION = "a" * 40
PLATFORM = "linux/amd64"
IMAGE = "twiggy:" + REVISION
MEDIA = "application/vnd.oci.image.manifest.v1+json"


def encode(value):
    return json.dumps(value).encode()


def digest(data):
    return sha256(data).hexdigest()


class ReleaseImageIdentity(unittest.TestCase):
    def verify(self, *, kind="containerd", wrong_config=False, damaged=False, missing=False):
        config = "sha256:" + "d" * 64 if wrong_config else CONFIG
        manifest = encode({"schemaVersion": 2, "mediaType": MEDIA, "config": {"digest": config}})
        manifest_hash = digest(manifest)
        descriptor = {
            "digest": "sha256:" + manifest_hash,
            "size": len(manifest),
            "mediaType": MEDIA,
        }
        loaded = {
            "Id": CONFIG if kind == "classic" else descriptor["digest"],
            "Os": "linux",
            "Architecture": "amd64",
            "Config": {"Labels": {"org.opencontainers.image.revision": REVISION}},
        }
        if kind != "classic":
            loaded["Descriptor"] = descriptor
        if kind == "contradictory":
            loaded["Id"] = "sha256:" + "e" * 64
        if kind == "other-platform":
            loaded["Architecture"] = "arm64"
        if kind == "other-revision":
            loaded["Config"]["Labels"]["org.opencontainers.image.revision"] = "b" * 40

        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "verify-image.sh").write_bytes(SCRIPT.read_bytes())
            (root / "inspect.json").write_bytes(encode([loaded]))
            docker = root / "docker"
            docker.write_text(
                '#!/bin/sh\n[ "$1 $2" = "image inspect" ] || exit 2\ncat inspect.json\n'
            )
            docker.chmod(0o700)
            image = root / "twiggy-image.tar.gz"
            with (
                gzip.GzipFile(image, "wb", mtime=0) as compression,
                tarfile.open(fileobj=compression, mode="w|") as archive,
            ):
                if not missing:
                    entry = tarfile.TarInfo("blobs/sha256/" + manifest_hash)
                    entry.size = len(manifest)
                    data = b"[" + manifest[1:] if damaged else manifest
                    archive.addfile(entry, BytesIO(data))

            scan = encode({"Metadata": {"ImageID": CONFIG}, "Results": []})
            bom = encode({"components": [{"name": "fixture"}]})
            report = encode(
                {
                    "eligible": True,
                    "reasons": [],
                    "revision": REVISION,
                    "contract": {"schema": "fixture", "content": "fixture"},
                    "security": {
                        "imageId": CONFIG,
                        "scanSha256": digest(scan),
                        "sbomSha256": digest(bom),
                    },
                }
            )
            files = {
                "twiggy-image.tar.gz": image.read_bytes(),
                "build.json": encode(
                    {"image": IMAGE, "imageId": CONFIG, "commit": REVISION, "platform": PLATFORM}
                ),
                "preflight.json": report,
                "vulnerabilities.json": scan,
                "sbom.cdx.json": bom,
                ".env": f"TWIGGY_IMAGE={IMAGE}\n".encode(),
                "compose.yaml": f'TWIGGY_RELEASE_RECORD: "{digest(report)}"\n'.encode(),
            }
            for name, raw in files.items():
                (root / name).write_bytes(raw)
            (root / "SHA256SUMS").write_text(
                "".join(f"{digest(raw)}  {name}\n" for name, raw in files.items())
            )
            env = {"PATH": str(root) + ":" + os.environ["PATH"]}
            return subprocess.run(
                ["bash", "verify-image.sh"],
                check=False,
                cwd=root,
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
            )

    def test_classic_matches_configuration_digest(self):
        run = self.verify(kind="classic")
        self.assertEqual(run.returncode, 0, run.stderr)

    def test_containerd_matches_packaged_manifest_and_configuration(self):
        run = self.verify()
        self.assertEqual(run.returncode, 0, run.stderr)

    def test_wrong_candidate_and_ambiguous_id_fail(self):
        for kwargs, message in [
            ({"wrong_config": True}, "manifest configuration digest"),
            ({"missing": True}, "manifest in the verified image archive"),
            ({"damaged": True}, "manifest digest"),
            ({"kind": "contradictory"}, "loaded Docker image ID"),
            ({"kind": "other-platform"}, "loaded image platform"),
            ({"kind": "other-revision"}, "source revision"),
        ]:
            with self.subTest(kwargs=kwargs):
                run = self.verify(**kwargs)
                self.assertNotEqual(run.returncode, 0)
                self.assertIn(message, run.stderr)


if __name__ == "__main__":
    unittest.main()
