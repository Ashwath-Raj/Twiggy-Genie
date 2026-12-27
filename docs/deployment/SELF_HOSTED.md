# Twiggy Genie on a single Ubuntu host

Twiggy Genie simulates payments, delivery and restaurant operations. Keep this release on a private host and use a loopback listener. Use a private SSH tunnel or authenticated VPN for operator access. The product uses one active service instance and one SQLite volume.

## Host prerequisites

Use an amd64 Ubuntu host with Docker Engine and the Docker Compose v2 plugin. Install Bash, Python 3, curl, tar and coreutils. The bundled image includes Node and the required local models. Allow space for the downloaded ZIP, release tarball, loaded image layers, SQLite data, an independent archive copy and a separate restore volume. A named data volume is local to one Docker Engine. Secure the Docker socket and limit Docker administration to trusted operators. [Docker Engine installation](https://docs.docker.com/engine/install/ubuntu/) · [Compose installation](https://docs.docker.com/compose/install/linux/)

Use the Actions artifact whose name ends in the exact release revision. Save the artifact ZIP digest, inner tarball digest and image ID independently from the archive. Only a release report with matching GitHub provenance and complete startup checks qualifies a package. The tarball and its manifest contain no runtime secrets. Keep all releases, scan evidence, and backup credentials out of public file serving directories.

## Clean installation

From an empty directory on the host, set the approved run and revision from the release evidence. Authenticate GitHub CLI with access to Actions artifacts. Replace the values before running the block. The release artifact contains a tarball and its SHA256SUMS file.

~~~bash
run_id='<successful GitHub Actions run ID>'
revision='<complete approved Git commit SHA>'
expected_tarball_sha='<independently verified tarball SHA-256>'
artifact="twiggy-local-candidate-$revision"
archive="twiggy-${revision:0:12}.tar.gz"

umask 077
gh run download "$run_id" --repo Ashwath-Raj/Twiggy-Genie --name "$artifact" --dir .
sha256sum --strict --check SHA256SUMS
printf '%s  %s\n' "$expected_tarball_sha" "$archive" | sha256sum --strict --check
mkdir bundle
tar --no-same-owner -xzf "$archive" -C bundle
cd bundle
sha256sum --strict --check SHA256SUMS
sudo docker image load --input twiggy-image.tar.gz
sudo bash verify-image.sh
sudo docker compose -p twiggy-release config --quiet
sudo docker compose -p twiggy-release up -d --pull never
curl --fail --show-error --retry 12 --retry-all-errors http://127.0.0.1:3000/health
curl --fail --show-error --retry 12 --retry-all-errors http://127.0.0.1:3000/ready
~~~

Use the extracted Compose manifest and .env in each command. Compose creates the named twiggy-release_twiggy-data volume, mounted at /data. It listens on 127.0.0.1:3000 on the host and mounts preflight.json read-only. The release maintains an SQLite database and journal in /data. Use the project name consistently so Compose reuses the same volume. An occupied loopback port can be changed by setting the documented TWIGGY_PORT in the process environment for Compose. On sudo-based hosts, pass that value using sudo env TWIGGY_PORT=… docker compose; leave the two checksums and bundled .env intact. Changing runtime settings beyond the release contract can require a freshly evaluated, verified image.

Open http://127.0.0.1:3000 in a private browser session, create a disposable shopper, check a catalogue listing and review a preview before explicit approval. Open Orders and confirm the receipt. Use an individually issued MCP session token over the same private endpoint. Configure and inspect operator roles through the documented trusted operator workflow. Never grant management access to the public or share operator tokens. [MCP protocol](../api/CLIENTS.md) · [Control Room](../modules/CONTROL_ROOM.md)

On a different workstation, use a private SSH port forward such as ssh -N -L 13000:127.0.0.1:3000 operator@your-host, then open http://127.0.0.1:13000. Keep the firewall closed to port 3000 and container administration ports. Restrict SSH to trusted networks and keys. If your organization authorizes an HTTPS reverse proxy, terminate TLS at the proxy, enforce authorization before forwarding, preserve Streamable HTTP/SSE, and keep the administrative surface private. Check the browser-origin policy, deny operator and management routes from any public listener and verify from an outside network before exposure. This bundle contains no configured public proxy or domain.

## Backups and separate-volume recovery

Record the running release SHA and image ID, and keep its verified tarball. Plan a quiet period and pause public/user traffic. Generate one private backup key and store its protected copy separately from the snapshot and the service data. Use new file names for each backup. The operations runbook shows the direct CLI and storage rules. [Exact backup CLI](../operations/RELEASE.md#backup-and-restore)

~~~bash
sudo docker compose -p twiggy-release exec -T twiggy node server/backup.ts keygen /data/recovery.key
sudo docker compose -p twiggy-release exec -T twiggy node server/backup.ts create /data/twiggy.sqlite /data/recovery.enc /data/recovery.key
sudo docker compose -p twiggy-release stop twiggy
sudo docker volume inspect twiggy-release_twiggy-data
~~~

After the clean stop, transfer the encrypted archive and key to separate protected locations. Capture the latest lineage-named .erasures file independently and keep any accompanying -wal and -shm files if present. The restore procedure requires the latest retained journal. A snapshot-era copy can miss deletions made after the snapshot. Preserve mode 0600 and service owner UID/GID 1000. Remove temporary unneeded key copies from the active volume after verifying the protected copies.

On the same host, leave the original volume intact. Create a different Compose project from the verified release directory while the original remains stopped. If you take a separate live instance for recovery, give it a different loopback port. Place the current journal and any sidecars, encrypted archive and private key in the new volume. Identify the mount via Docker. Use a privileged local copy to install these files with owner and group 1000 and mode 0600. Preserve the original journal basename. The main destination SQLite file must be absent.

~~~bash
sudo docker compose -p twiggy-restore create --pull never
sudo docker volume inspect twiggy-restore_twiggy-data
# Install the preserved journal, archive and key into the new volume now.
sudo docker compose -p twiggy-restore run --rm --no-deps --entrypoint node twiggy \
  server/backup.ts restore /data/recovery.enc /data/twiggy.sqlite /data/recovery.key
sudo docker compose -p twiggy-restore up -d --pull never
curl --fail http://127.0.0.1:3000/ready
~~~

Sign in again. Verify one known test receipt, retained account settings, deletion state and data isolation. Backup restore invalidates old sessions and confirmations. Keep the original volume and independently retained journal until the new service passes. Keep durable archive and key copies private and off-volume. A missing key prevents decryption. Losing the independent journal prevents proof that later erasures survived. The current snapshot limit is 256 MiB.

## Restart, replacement, upgrade and rollback

~~~bash
sudo docker compose -p twiggy-release restart twiggy
sudo docker compose -p twiggy-release up -d --pull never --force-recreate twiggy
sudo docker compose -p twiggy-release ps
sudo docker compose -p twiggy-release logs --tail 70 twiggy
~~~

Run the health, readiness and same-account receipt checks after each operation. Stop traffic and back up before changing release versions. Verify the new artifact and image separately, then rehearse on a copy of persistent storage and the current journal. Retain the older image, its exact bundle and a compatible backup for rollback. A changed schema can make the current database incompatible with the old image. Recover the compatible backup into another volume, with the latest erasure journal, before restoring traffic. Recheck app readiness, authenticated receipt and deletion state. Avoid docker compose down --volumes on any project with data you need.

If the container fails to start, inspect Compose status and its logs. Verify image ID, source label, archive and evidence checksums, host port availability, /data permissions and disk space. Do not bypass preflight failures. Do not publish raw logs or access tokens.

## Qualification scope

Local Compose checks apply to the exact image and build in the companion acceptance evidence. Public hosting, external uptime, a second independently exercised model provider, authorized production-derived regression cases, physical microphone/mobile tests, human screen-reader testing and supplier ingredient and kitchen provenance require separate qualification.
