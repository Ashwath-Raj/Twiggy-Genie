# Local verification and release

The GitHub Actions workflow **Verify ordering** checks pull request merge candidates and pushes to `main` and version tags. The workflow cancels superseded pull request runs. Manual releases run independently. Builds use the checked-in lockfile and digest-pinned Node image. Each PR verifies the exported package and the required `verify` check enforces release policy. Browser, ranking and Inspector checks use the same running image that is checked for persistence and exported for release.

## Run from a clean checkout

Install Node 24, Docker with Compose, Python 3 and Git. The source-hosted voice checks also use eSpeak NG. PDF rasterization uses the locked Node dependencies. Run commands from the repository root.

```sh
npm ci
npm run lint
npm run build
npm test
npm run bench
```

The test and start scripts download and verify the pinned local model files. To run a clean Docker build using the commit as the revision:

```sh
docker build --build-arg BUILD_REVISION="$(git rev-parse HEAD)" -t twiggy:local .
docker compose up -d --pull never
curl --fail http://127.0.0.1:3000/health
```

The source Compose file explicitly selects evaluation mode on loopback. The exported Compose file instead mounts the qualification report read-only. Startup validates its revision, coverage, evaluation window, live configuration, zero release findings, baked build instance and the expected Docker ID supplied by Compose. Run the included verify-image.sh after loading the image. It checks the image ID reported by Docker, source label, manifest, release evidence, vulnerability report and SBOM. Production also checks the migrated database and a digest of the application, built storefront, fixtures and lockfile before serving. The old TWIGGY_EVALUATION_ONLY switch has no effect. An administrator who can replace both configuration and evidence remains outside this trust boundary. On startup configuration drift, a local profile triggers a separate in-memory diagnostic evaluation and provider profiles record an approval requirement. Results go to evaluation-UUID.json next to the database. A diagnostic cannot authorize startup. Verify the distribution checksum and loaded image ID before running it. A raw production launch without the report fails. Open http://127.0.0.1:3000/. `docker compose down` stops the app and retains the volume. `TWIGGY_PORT` can select another loopback port.

## Extract and install a local release

Use **Verify ordering → Run workflow** with **Generate a downloadable local release after verification** selected. The downloadable candidate artifact contains the compressed package and an external checksum file. The workflow checks the exported package in a clean Compose project before uploading it. The separate release-approval check fails if the image scan reports any high or critical findings, even when the candidate installed successfully. The package contains a Docker-loadable image archive, a Compose file, an image SBOM, vulnerability evidence, a generated `.env` with the image tag, build metadata and these instructions.

From a new folder containing the downloaded artifact:

```sh
sha256sum --check SHA256SUMS
mkdir twiggy
tar -xzf twiggy-*.tar.gz -C twiggy
cd twiggy
sha256sum --check SHA256SUMS
docker image load --input twiggy-image.tar.gz
bash verify-image.sh
docker compose up -d --pull never
curl --fail http://127.0.0.1:3000/health
```

The package records the commit and exact Docker image ID. Archive names, ownership metadata and gzip headers are normalized. Debian security updates are resolved at image build time, so builds may produce different image IDs on different dates. The Compose artifact check reloads the same image ID, starts a clean volume on port 3300, and exercises authenticated checkout, receipt recovery, graceful restart, container replacement, and sign-in against a separate restored database.

## Security evidence

The integrity job runs formatting, TypeScript, workflow and shell checks, scans the change range for secrets, and publishes the npm audit and dependency SBOM. The packaged job publishes a CycloneDX inventory and the full image scan. The scanner database timestamp is included in the package and CI evidence. The required verification check fails when any HIGH or CRITICAL image finding is reported, or when source, application or package qualification fails. Packaging requires a clean release scan, including manual dispatches. [Advisory inventory](../archive/remediation/SECURITY_REMEDIATION.md) The builder uses npm to install and test the application. The pinned runtime starts Node directly. It includes the locally compiled eSpeak NG command and its corresponding source under `/usr/local/share/doc/espeak-ng/`. The PDF renderer runs as a bounded Node subprocess. Existing data volumes use UID and GID 1000. Downloaded scanner archives are pinned by version and SHA-256.

## Backup and restore

The running container stores canonical data at `/data/twiggy.sqlite`. To use the backup CLI, mount a private backup directory as `/backup` on a separate container sharing the data volume. Set `TWIGGY_IMAGE` to the image verified above. For the downloadable package, get the tag with `jq -r .image build.json`. The example assumes a Docker volume named `twiggy_twiggy-data`, as created by Compose with the project name `twiggy`.

```sh
mkdir -m 700 backup
TWIGGY_IMAGE=twiggy:local
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/backup:/backup" "$TWIGGY_IMAGE" \
  node server/backup.ts keygen /backup/twiggy.key
docker run --rm --user "$(id -u):$(id -g)" \
  -v twiggy_twiggy-data:/data -v "$PWD/backup:/backup" "$TWIGGY_IMAGE" \
  node server/backup.ts create /data/twiggy.sqlite /backup/twiggy.backup /backup/twiggy.key
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/backup:/backup" "$TWIGGY_IMAGE" \
  -v twiggy_twiggy-data:/data \
  node server/backup.ts restore /backup/twiggy.backup /data/restored.sqlite /backup/twiggy.key
```

The backup user needs write permission on both directories. The first backup registers a lineage and creates a private UUID.erasures SQLite file next to the database. Retain that current journal separately from snapshots. Protect its account references and hashed keys as private data. Quiesce all writers before copying the journal and before restoring. Use the latest journal in the destination directory, never the archived version. Restore refuses missing journals and archives without a lineage. A pre-upgrade archive alone cannot establish which preferences were later deleted. A rolled-back journal paired with an equally old snapshot cannot be detected by the local watermark. SQLite WAL does not guarantee cross-file power-loss atomicity. Retain the original volume until the restored application passes account and deletion checks.

 Store the key separately from the encrypted archive after export. Restore targets must be new paths. Validate the restored instance before changing the active database mount. Restored accounts sign in again because sessions and recovery codes are revoked during restore.

## Manual device qualification

Record the candidate SHA, device and browser versions, assistive technology version, expected result, actual result and any evidence for each scenario. Use a disposable account and simulated orders. Browser automation covers selected keyboard and accessibility paths. These device scenarios remain open until someone performs them on the indicated equipment.

| Scenario | Reproduction and acceptance |
| --- | --- |
| Desktop screen reader | With NVDA or VoiceOver, open Tools and visit discovery, planning, Bench and the Control Room as an authorized user. Check headings, control names, live updates, focus restoration and alert names. Navigate back to the cart and verify it announces the item count. |
| Keyboard only | Tab through the storefront, graph filters, PDF review, schedules and group cart. Open and close dialogs with the keyboard. Confirm focus returns to the opener and that checkout requires a separate confirmation. |
| Desktop microphone | Grant permission and request a dish aloud. Review and correct the draft transcript. Interrupt speech, then explicitly send the text. Repeat with permission denied and verify the text fallback. |
| Mobile microphone | Test an actual Android or iOS browser in portrait mode. Record, cancel, restart, suspend the app during recording and verify that resuming preserves cart state and requires explicit confirmation. |
| Noise and interruption | Repeat with ambient noise and pause mid-sentence. Record recognition misses and supported language behaviour. Interrupt the network after a cart preview and verify that reload shows progress and preserves one staged cart line. |
| Closed browser | Close the browser before a scheduled reminder becomes due. Reopen it and check the durable inbox. Operating-system push delivery while the browser is closed requires a deployment and browser notification qualification. |

New erasure journals carry a lineage identifier. Older journals retain the legacy format. A missing journal, sequence gap or mismatched new journal prevents restore. Quiesce all writers and keep the current independently retained journal. Simultaneous rollback of both stores remains undetectable.
