# Local verification and release

The GitHub Actions workflow **Verify ordering** checks exact pull request heads and pushes to `main` and version tags. The workflow cancels superseded pull request runs. Manual releases run independently. Builds use the checked-in lockfile and digest-pinned Node image. Each PR verifies the exported package and the required `verify` check enforces release policy. Browser, ranking and Inspector checks use the same running image that is checked for persistence and exported for release.

## Run from a clean checkout

Install Node 24, Docker with Compose, Python 3 and Git. The source-hosted voice checks also use eSpeak NG. PDF rasterization uses the locked Node dependencies. Run commands from the repository root.

```sh
npm ci
npm run lint
npm run build
npm test
npm run bench
```

The test and start scripts download and verify the pinned local model files. For a development build, leave BUILD_REVISION at its default of `local`. The source Compose file can start this unversioned image only.

```sh
docker build -t twiggy:local .
docker compose up -d --pull never
curl --fail http://127.0.0.1:3000/health
```

Open http://127.0.0.1:3000/. Source Compose explicitly selects local evaluation mode on loopback. Set `TWIGGY_PORT` for another port. Run `docker compose down` to stop the app and retain the volume. Keep this project separate from the release installation.

### Versioned images

CI supplies the exact Git revision and a distinct build identity. Every revisioned container requires production configuration, even when launched directly. Launching one with the source Compose file, missing evidence or test flags fails. Use the bundle's Compose file and run its `verify-image.sh` first. That script checks platform, source label, release evidence, vulnerability report and SBOM. It verifies a classic image configuration digest directly. On the containerd image store it verifies the Docker-reported manifest against the checksummed package and confirms the manifest references the qualified configuration. See the [Ubuntu operator guide](../deployment/SELF_HOSTED.md).

The release launcher mounts `preflight.json` read-only and supplies the expected Docker ID and the SHA-256 of that record. Startup checks the identity, revision, eligibility, installed assets and source before opening the shopper database. After migration it compares the SQL schema, scan, evaluation window, dataset and active configuration before serving requests. Protect the package and its independent checksum. The application cannot inspect its own Docker daemon or protect against an administrator who replaces both launcher and evidence.

A change to a prompt, model, provider, parameters or runtime configuration invalidates the previous evidence. A local profile can run an isolated diagnostic. By default provider changes record an approval requirement. The optional Ollama diagnostic is restricted to the local model and loopback. Reports are written as `evaluation-UUID.json` beside the database. A diagnostic cannot authorize startup.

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

The following rehearsal uses the installed Compose project and its service user. Run in the extracted release directory against a disposable volume. Each output path must be new. Stop shopper traffic and background changes before copying the journal or switching databases.

```sh
docker compose exec -T twiggy node server/backup.ts keygen /data/smoke.key
docker compose exec -T twiggy node server/backup.ts create /data/twiggy.sqlite /data/smoke.backup /data/smoke.key
docker compose exec -T twiggy node server/backup.ts restore /data/smoke.backup /data/restored.sqlite /data/smoke.key
```

For retained backups, supply an independently protected private key file and export the encrypted snapshot off-volume. The rehearsal keeps its disposable key beside its data. Never rely on that arrangement for recovery. The key must be a private regular file containing the original 32 bytes. Losing the only copy prevents recovery. The CLI limits the snapshot to 256 MiB, authenticates the archive, migrates a scratch copy and refuses to overwrite existing SQLite or index files. Restored accounts sign in again. Old sessions, recovery codes and confirmations cannot be reused.

**Deletion continuity depends on the latest independent journal.** Retain the live `<lineage UUID>.erasures` SQLite file separately from old backups. Protect its account references and hashed keys. Stop writers before copying it and retain any required SQLite sidecars. Place the current journal beside the new destination database with private permissions, owned by the service user. Restore reconciles it under a write reservation. Startup rechecks deletions that occurred while the restored file was offline. Keep the original volume until sign-in, receipts and erasures have been verified using the new path.

A missing journal or an archive without lineage blocks restore. New format v3 checks lineage, sequence, watermark and entry checksums. Legacy formats have fewer checks. The journal and the main database normally share a volume. Preserve the journal independently before replacing that volume. Simultaneous loss of both stores or coordinated rollback of both past the deletion cannot guarantee erasure. SQLite WAL does not guarantee cross-file power-loss atomicity.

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
