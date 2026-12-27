"""Independent Linux package exercise. Docker import is verified in CI separately.

Pass an archive, its *external* SHA-256 and the full candidate revision. Needs
mcp-inspector, bwrap, Python 3.12+ and the application's test dependencies.
All generated accounts, databases, keys and unpacked layers stay temporary.
"""

import argparse
import gzip
import json
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


def digest(stream):
    h = sha256()
    for b in iter(lambda: stream.read(2**20), b""):
        h.update(b)
    return h.hexdigest()


def layer_data(member, directory):
    # Inside an OCI mount, absolute links reference the image, never the host.
    # Translate to the equivalent relative target before applying Python's
    # restrictive data filter. Refuse special files and unsupported whiteouts.
    if "dev" in Path(member.name).parts[:1] and member.isdev():
        return None  # bwrap supplies a fresh /dev mount
    assert not Path(member.name).name.startswith(".wh.")
    if member.issym() and member.linkname.startswith("/"):
        parent = Path("/") / Path(member.name).parent
        member = member.replace(linkname=os.path.relpath(member.linkname, parent))
    return tarfile.data_filter(member, directory)


class Feed:
    def __init__(self, stream, hasher):
        self.stream, self.hasher = stream, hasher

    def read(self, size=-1):
        data = self.stream.read(size)
        self.hasher.update(data)
        return data


def unpack(package, checksum, revision, root, preflight):
    with package.open("rb") as handle:
        assert digest(handle) == checksum
    print("PASS release archive SHA-256", checksum, flush=True)
    with tempfile.TemporaryFile() as image:
        files = {}
        hashes = {}
        with tarfile.open(package, "r|gz") as archive:
            for entry in archive:
                if entry.isdir():
                    continue
                name = entry.name.removeprefix("./")
                assert entry.isfile() and name == Path(name).name and name not in hashes
                stream = archive.extractfile(entry)
                if name == "twiggy-image.tar.gz":
                    h = sha256()

                    with gzip.GzipFile(fileobj=Feed(stream, h), mode="rb") as gz:
                        shutil.copyfileobj(gz, image, 2**20)
                    hashes[name] = h.hexdigest()
                else:
                    files[name] = stream.read()
                    hashes[name] = sha256(files[name]).hexdigest()
        expected = {k: v for v, k in (x.split() for x in files["SHA256SUMS"].decode().splitlines())}
        assert expected == {k: v for k, v in hashes.items() if k != "SHA256SUMS"}
        build = json.loads(files["build.json"])
        record = json.loads(files["preflight.json"])
        scan = json.loads(files["vulnerabilities.json"])
        assert record["eligible"] and not record["reasons"]
        assert hashes["sbom.cdx.json"] == record["security"]["sbomSha256"]
        assert hashes["vulnerabilities.json"] == record["security"]["scanSha256"]
        assert (
            'TWIGGY_RELEASE_RECORD: "' + hashes["preflight.json"] + '"'
            in files["compose.yaml"].decode()
        )
        assert revision == build["commit"] == build["sourceLabel"] == record["revision"]
        image_id = build["imageId"]
        assert image_id == record["security"]["imageId"] == scan["Metadata"]["ImageID"]
        assert not any(
            v["Severity"] in ("HIGH", "CRITICAL")
            for r in scan["Results"]
            for v in r.get("Vulnerabilities") or []
        )
        assert json.loads(files["sbom.cdx.json"])["components"]
        preflight.write_bytes(files["preflight.json"])
        image.seek(0)
        with tarfile.open(fileobj=image, mode="r:") as oci:
            manifest = json.load(oci.extractfile("manifest.json"))
            [ref] = [
                item for item in manifest if item["Config"] == "blobs/" + image_id.replace(":", "/")
            ]
            data = oci.extractfile(ref["Config"]).read()
            assert "sha256:" + sha256(data).hexdigest() == image_id
            config = json.loads(data)
            assert config["config"]["Labels"]["org.opencontainers.image.revision"] == revision
            assert config["config"]["Env"] == build["environment"]
            assert config["config"]["Cmd"] == ["node", "server/main.ts"]
            for key, expected in zip(ref["Layers"], config["rootfs"]["diff_ids"], strict=True):
                stream = oci.extractfile(key)
                # Docker save provides uncompressed layers or gzip blobs.
                h = digest(stream)
                assert key == "blobs/sha256/" + h
                stream.seek(0)
                if stream.read(2) == b"\x1f\x8b":
                    stream.seek(0)
                    with gzip.GzipFile(fileobj=stream, mode="rb") as gz:
                        h = digest(gz)
                assert "sha256:" + h == expected
                stream.seek(0)
                with tarfile.open(fileobj=stream, mode="r:*") as layer:
                    layer.extractall(root, filter=layer_data)
        print(
            "PASS internal checksums, security, SBOM, image configuration and",
            len(ref["Layers"]),
            "ordered layer digests",
            image_id,
            flush=True,
        )
    assert (root / "app/build-instance").read_text() == record["instance"]
    assert (root / "app/source-revision").read_text() == revision
    (root / "app/preflight.json").touch(exist_ok=False)  # read-only bind mount destination
    return build


class PrivacyCheck:
    """Two package clients, an older snapshot and two distinct erasure cutovers."""

    markers = ("471824–471829", "581234–581240")

    def __init__(self, client):
        self.base = client["BASE_URL"]
        assert re.fullmatch(r"http://127\.0\.0\.1:\d+", self.base)
        self.users = [
            json.loads(Path(client[name]).read_text())["credentials"]
            for name in ("PACKAGE_BUYER", "RELEASE_SMOKE_STATE")
        ]
        self.tokens = [self.call("login", body=u)["token"] for u in self.users]
        assert self.tokens[0] != self.tokens[1]
        for i, marker in enumerate(self.markers):
            assert self.call(
                "memory", self.tokens[i], {"kind": "price_range", "value": marker}
            ) == {"ok": True}

    def call(self, path, token=None, body=None, method=None, expected=200, key=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
            if body or method == "DELETE":
                headers["Idempotency-Key"] = key or str(uuid4())
        req = Request(
            self.base + "/api/" + path,
            json.dumps(body).encode() if body else None,
            headers,
            method=method,
        )
        try:
            with urlopen(req, timeout=15) as response:
                assert response.status == (201 if path == "memory" and body else expected)
                return json.load(response)
        except HTTPError as err:
            assert expected == err.code == 401
            return None

    def delete(self, i):
        key = str(uuid4())
        for _ in range(2):
            assert self.call("memory", self.tokens[i], method="DELETE", key=key) == {"ok": True}

    def encrypted(self, snapshot):
        ciphertext = snapshot.read_bytes()
        assert ciphertext.startswith(b"twiggy-genie-sqlite-backup:1\n")
        for text in [*self.markers, *self.tokens, *(v for u in self.users for v in u.values())]:
            assert text.encode() not in ciphertext

    def verify(self, database, erased, phase):
        if phase == "restore":
            for t in self.tokens:
                self.call("memory", t, expected=401)
            self.tokens = [self.call("login", body=u)["token"] for u in self.users]
        with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
            owners = []
            for i, user in enumerate(self.users):
                (uid,) = db.execute(
                    "SELECT id FROM users WHERE email=?", (user["email"],)
                ).fetchone()
                owners.append(uid)
                body = self.call("memory", self.tokens[i])
                assert self.markers[1 - i] not in json.dumps(body, ensure_ascii=False)
                expected = [] if i < erased else [self.markers[i]]
                assert [f["value"] for f in body["facts"] if f["kind"] == "price_range"] == expected
                rows = db.execute("SELECT body FROM memory_facts WHERE uid=?", (uid,)).fetchall()
                facts = [json.loads(f[0]) for f in rows]
                assert [f["value"] for f in facts if f["kind"] == "price_range"] == expected
                if i < erased:
                    assert not facts
                    for table in ("memory_orders", "memory_revisions"):
                        for row in db.execute(f"SELECT * FROM {table} WHERE uid=?", (uid,)):
                            assert self.markers[i] not in str(row)
                    assert db.execute(
                        "SELECT count(*) FROM memory_orders WHERE uid=?", (uid,)
                    ).fetchone() == (0,)
                assert db.execute("SELECT count(*) FROM orders WHERE uid=?", (uid,)).fetchone() == (
                    1,
                )
            assert len(set(owners)) == 2
        print("PASS packaged preference isolation", phase, "erased", erased, "receipts 2")


def run(args, scratch):
    root = scratch / "root"
    data = scratch / "storage"
    report = scratch / "preflight.json"
    root.mkdir()
    data.mkdir()
    build = unpack(args.package, args.digest, args.revision, root, report)
    port = args.port
    base = f"http://127.0.0.1:{port}"
    env = dict(item.split("=", 1) for item in build["environment"])
    env.update(
        TWIGGY_RELEASE_RECORD=sha256(report.read_bytes()).hexdigest(),
        TWIGGY_RELEASE_IMAGE=build["imageId"],
        HOST="127.0.0.1",
        PORT=str(port),
    )
    client = {
        "BASE_URL": base,
        "RELEASE_SMOKE_STATE": str(scratch / "api.json"),
        "PACKAGE_BUYER": str(scratch / "buyer.json"),
        "MCP_INSPECTOR": os.environ["MCP_INSPECTOR"],
        "PATH": os.environ["PATH"],
        "HOME": os.environ["HOME"],
    }
    assert not (data / "twiggy.sqlite").exists()

    def cmd(*node, database="twiggy.sqlite"):
        return [
            "bwrap",
            "--die-with-parent",
            "--ro-bind",
            str(root),
            "/",
            "--proc",
            "/proc",
            "--dev",
            "/dev",
            "--tmpfs",
            "/tmp",
            "--ro-bind",
            str(report),
            "/app/preflight.json",
            "--bind",
            str(data),
            "/data",
            "--clearenv",
            *[
                a
                for k, v in {**env, "DB_PATH": "/data/" + database}.items()
                for a in ("--setenv", k, v)
            ],
            "--chdir",
            "/app",
            "--",
            "/usr/local/bin/node",
            *node,
        ]

    subprocess.run(
        cmd(
            "-e",
            """const fs=require('fs'),assert=require('assert/strict')
assert.equal(process.cwd(),'/app')
assert.match(fs.readFileSync('dist/index.html','utf8'),/Twiggy Genie/)
console.log('PASS isolated image, bundled Node runtime and built storefront',process.version)
""",
        ),
        check=True,
        timeout=25,
    )

    @contextmanager
    def running(database):
        with tempfile.TemporaryFile() as info:
            command = cmd("server/main.ts", database=database)
            command[1:1] = ["--info-fd", str(info.fileno())]
            proc = subprocess.Popen(command, stdout=subprocess.DEVNULL, pass_fds=(info.fileno(),))
            try:
                for _ in range(200):
                    assert proc.poll() is None, proc.returncode
                    try:
                        with urlopen(base + "/ready", timeout=2) as r:
                            if r.status == 200:
                                break
                    except OSError:
                        pass
                    time.sleep(0.25)
                else:
                    raise TimeoutError("Package failed to become ready")
                with urlopen(base + "/", timeout=10) as r:
                    assert "Twiggy Genie" in r.read().decode()
                yield
            finally:
                if proc.poll() is None:
                    info.seek(0)
                    try:
                        os.kill(json.load(info)["child-pid"], signal.SIGTERM)
                        assert proc.wait(45) == 0, proc.returncode
                    except BaseException:
                        if proc.poll() is None:
                            proc.kill()
                            proc.wait()
                        raise

    if args.browser:
        from shopper_browser import run as exercise_browser

        with running("browser.sqlite"):
            exercise_browser(base, data / "browser.sqlite")
    if args.assistant:
        with running("assistant.sqlite"):
            subprocess.run(
                [sys.executable, "-u", "tests/synthetic-shopper.py"],
                env={**client, "DB_PATH": str(data / "assistant.sqlite")},
                check=True,
                timeout=900,
            )
    privacy = None
    for phase in ("seed", "restart", "replacement", "restore"):
        database = "restored.sqlite" if phase == "restore" else "twiggy.sqlite"
        if phase == "replacement":
            # Independently unpack a second copy, retaining only the data mount.
            shutil.rmtree(root)
            root.mkdir()
            assert build == unpack(args.package, args.digest, args.revision, root, report)
        with running(database):
            subprocess.run(
                [sys.executable, "-u", "tests/package_client.py", phase],
                env=client,
                check=True,
                timeout=300,
            )
            subprocess.run(
                ["node", "scripts/ci/release-smoke.mjs", phase], env=client, check=True, timeout=100
            )
            with sqlite3.connect((data / database).as_uri() + "?mode=ro", uri=True) as db:
                assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
                assert not db.execute("PRAGMA foreign_key_check").fetchall()
                assert db.execute(
                    "SELECT count(*), count(DISTINCT uid) FROM orders"
                ).fetchone() == (
                    2,
                    2,
                )
            if phase == "seed":
                privacy = PrivacyCheck(client)
                privacy.verify(data / database, 0, "before-backup")
                for operation in [
                    ("keygen", "/data/session.key"),
                    ("create", "/data/twiggy.sqlite", "/data/snapshot", "/data/session.key"),
                ]:
                    subprocess.run(cmd("server/backup.ts", *operation), timeout=100, check=True)
                privacy.encrypted(data / "snapshot")
                privacy.delete(0)
                privacy.verify(data / database, 1, "first-erasure")
                subprocess.run(
                    cmd(
                        "server/backup.ts",
                        "restore",
                        "/data/snapshot",
                        "/data/restored.sqlite",
                        "/data/session.key",
                    ),
                    timeout=100,
                    check=True,
                )
                # Inspect the offline copy before an application can reconcile it at startup.
                privacy.verify(data / "restored.sqlite", 1, "published-copy")
            elif phase == "restart":
                privacy.verify(data / database, 1, phase)
                privacy.delete(1)
                privacy.verify(data / database, 2, "offline-erasure")
            else:
                privacy.verify(data / database, 2, phase)
        print("PASS isolated Linux filesystem", phase, "two owners and clean shutdown", flush=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    parser = argparse.ArgumentParser()
    parser.add_argument("package", type=Path)
    parser.add_argument("digest")
    parser.add_argument("revision")
    parser.add_argument("--port", type=int, default=3976)
    parser.add_argument("--assistant", action="store_true")
    parser.add_argument(
        "--browser", action="store_true", help="requires Python Playwright and Chromium"
    )
    args = parser.parse_args()
    assert re.fullmatch("[0-9a-f]{40}", args.revision)
    assert re.fullmatch("[0-9a-f]{64}", args.digest)
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="twiggy-linux-") as work:
        run(args, Path(work))
