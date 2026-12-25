# Security remediation and release qualification

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

## Reproduced baseline

The rescan read the published Docker archive for `dbe85667f49249aa656b6afcf7624173ff9e6bbd` directly. Trivy 0.77.0 used a newly downloaded vulnerability database published at `2026-12-24T07:22:07.352211056Z`. The image ID was `sha256:552aeb12fcfbc13ddedd815fa843469d1555701679106b3c5e8f3bee3d3a8885`. The scanner reproduced 86 HIGH findings across 32 advisories, zero CRITICAL findings and zero high or critical Node package findings. The original scan remains in the [historical dispatch](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51550589407).

The [Debian Security Tracker](https://security-tracker.debian.org/tracker) listed each corresponding Trixie issue as open without a fixed version. Installed versions below come from the scan. Package context describes the verified dependency role where available. Advisory-specific reachability and applicability remain unverified where only package presence was established. Residual risk acceptance is open.

| Advisory | Debian source and installed runtime packages | Trixie fixed version | Package context |
| --- | --- | --- | --- |
| [CVE-2025-69720](https://security-tracker.debian.org/tracker/CVE-2025-69720) | `ncurses`: libncursesw6, libtinfo6, ncurses-base, ncurses-bin at `6.5+20250216-2` | None published | OS terminal libraries and utilities |
| [CVE-2026-113351](https://security-tracker.debian.org/tracker/CVE-2026-113351) | `expat`: libexpat1 at `2.9.0-1~deb13u1` | None published | OS parsing libraries used by the image dependency graph |
| [CVE-2026-115506](https://security-tracker.debian.org/tracker/CVE-2026-115506) | `expat`: libexpat1 at `2.9.0-1~deb13u1` | None published | OS parsing libraries used by the image dependency graph |
| [CVE-2026-117610](https://security-tracker.debian.org/tracker/CVE-2026-117610) | `expat`: libexpat1 at `2.9.0-1~deb13u1` | None published | OS parsing libraries used by the image dependency graph |
| [CVE-2026-118370](https://security-tracker.debian.org/tracker/CVE-2026-118370) | `expat`: libexpat1 at `2.9.0-1~deb13u1` | None published | OS parsing libraries used by the image dependency graph |
| [CVE-2026-119373](https://security-tracker.debian.org/tracker/CVE-2026-119373) | `sqlite3`: libsqlite3-0 at `3.46.1-7+deb13u2` | None published | System SQLite library required by Debian NSS and GPG; Node also ships its own SQLite runtime |
| [CVE-2026-119374](https://security-tracker.debian.org/tracker/CVE-2026-119374) | `sqlite3`: libsqlite3-0 at `3.46.1-7+deb13u2` | None published | System SQLite library required by Debian NSS and GPG; Node also ships its own SQLite runtime |
| [CVE-2026-119379](https://security-tracker.debian.org/tracker/CVE-2026-119379) | `sqlite3`: libsqlite3-0 at `3.46.1-7+deb13u2` | None published | System SQLite library required by Debian NSS and GPG; Node also ships its own SQLite runtime |
| [CVE-2026-119586](https://security-tracker.debian.org/tracker/CVE-2026-119586) | `sqlite3`: libsqlite3-0 at `3.46.1-7+deb13u2` | None published | System SQLite library required by Debian NSS and GPG; Node also ships its own SQLite runtime |
| [CVE-2026-12064](https://security-tracker.debian.org/tracker/CVE-2026-12064) | `curl`: libcurl3t64-gnutls at `8.14.1-2+deb13u7` | None published | Poppler dependency for document rendering |
| [CVE-2026-137717](https://security-tracker.debian.org/tracker/CVE-2026-137717) | `krb5`: libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 at `1.21.3-5+deb13u2` | None published | Transitive dependencies of Debian curl |
| [CVE-2026-137992](https://security-tracker.debian.org/tracker/CVE-2026-137992) | `expat`: libexpat1 at `2.9.0-1~deb13u1` | None published | OS parsing libraries used by the image dependency graph |
| [CVE-2026-144713](https://security-tracker.debian.org/tracker/CVE-2026-144713) | `krb5`: libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 at `1.21.3-5+deb13u2` | None published | Transitive dependencies of Debian curl |
| [CVE-2026-144715](https://security-tracker.debian.org/tracker/CVE-2026-144715) | `krb5`: libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 at `1.21.3-5+deb13u2` | None published | Transitive dependencies of Debian curl |
| [CVE-2026-146838](https://security-tracker.debian.org/tracker/CVE-2026-146838) | `glibc`: libc-bin, libc6 at `2.41-12+deb13u6` | None published | Core runtime shared by Node and child processes |
| [CVE-2026-149235](https://security-tracker.debian.org/tracker/CVE-2026-149235) | `nss`: libnss3 at `2:3.110-1+deb13u5` | None published | Poppler dependency for document rendering |
| [CVE-2026-154739](https://security-tracker.debian.org/tracker/CVE-2026-154739) | `sqlite3`: libsqlite3-0 at `3.46.1-7+deb13u2` | None published | System SQLite library required by Debian NSS and GPG; Node also ships its own SQLite runtime |
| [CVE-2026-154740](https://security-tracker.debian.org/tracker/CVE-2026-154740) | `sqlite3`: libsqlite3-0 at `3.46.1-7+deb13u2` | None published | System SQLite library required by Debian NSS and GPG; Node also ships its own SQLite runtime |
| [CVE-2026-16742](https://security-tracker.debian.org/tracker/CVE-2026-16742) | `systemd`: libsystemd0, libudev1 at `257.13-1~deb13u1` | None published | OS shared libraries |
| [CVE-2026-24882](https://security-tracker.debian.org/tracker/CVE-2026-24882) | `gnupg2`: dirmngr, gnupg, gnupg-l10n, gpg, gpg-agent, gpgconf, gpgsm at `2.4.7-21+deb13u1, 2.4.7-21+deb13u1+b5` | None published | Poppler package dependency chain; the application invokes the PDF renderer |
| [CVE-2026-37555](https://security-tracker.debian.org/tracker/CVE-2026-37555) | `libsndfile`: libsndfile1 at `1.2.2-2+deb13u1` | None published | Speech/audio runtime package chain |
| [CVE-2026-52490](https://security-tracker.debian.org/tracker/CVE-2026-52490) | `tiff`: libtiff6 at `4.7.0-3+deb13u3` | None published | Poppler image decoding dependency |
| [CVE-2026-54369](https://security-tracker.debian.org/tracker/CVE-2026-54369) | `acl`: libacl1 at `2.3.2-2+b1` | None published | Core OS library |
| [CVE-2026-76642](https://security-tracker.debian.org/tracker/CVE-2026-76642) | `util-linux`: bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux at `1:2.41.5-0+deb13u1, 1:4.16.0-2+really2.41.5-0+deb13u1, 2.41.5-0+deb13u1` | None published | Core OS utilities and shared libraries |
| [CVE-2026-78408](https://security-tracker.debian.org/tracker/CVE-2026-78408) | `util-linux`: bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux at `1:2.41.5-0+deb13u1, 1:4.16.0-2+really2.41.5-0+deb13u1, 2.41.5-0+deb13u1` | None published | Core OS utilities and shared libraries |
| [CVE-2026-78409](https://security-tracker.debian.org/tracker/CVE-2026-78409) | `util-linux`: bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux at `1:2.41.5-0+deb13u1, 1:4.16.0-2+really2.41.5-0+deb13u1, 2.41.5-0+deb13u1` | None published | Core OS utilities and shared libraries |
| [CVE-2026-78410](https://security-tracker.debian.org/tracker/CVE-2026-78410) | `util-linux`: bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux at `1:2.41.5-0+deb13u1, 1:4.16.0-2+really2.41.5-0+deb13u1, 2.41.5-0+deb13u1` | None published | Core OS utilities and shared libraries |
| [CVE-2026-8458](https://security-tracker.debian.org/tracker/CVE-2026-8458) | `curl`: libcurl3t64-gnutls at `8.14.1-2+deb13u7` | None published | Poppler dependency for document rendering |
| [CVE-2026-88806](https://security-tracker.debian.org/tracker/CVE-2026-88806) | `libx11`: libx11-6, libx11-data, libx11-xcb1 at `2:1.8.12-1` | None published | OS graphics/audio package chain |
| [CVE-2026-88807](https://security-tracker.debian.org/tracker/CVE-2026-88807) | `libxrender`: libxrender1 at `1:0.9.12-1` | None published | OS graphics/audio package chain |
| [CVE-2026-91094](https://security-tracker.debian.org/tracker/CVE-2026-91094) | `dpkg`: dpkg at `1.22.22` | None published | OS installation tooling |
| [CVE-2026-9538](https://security-tracker.debian.org/tracker/CVE-2026-9538) | `perl`: perl-base at `5.40.1-6+deb13u1` | None published | OS utility interpreter |

## Candidate changes

- The runtime uses a time-bounded PDF.js child process with the pinned Node canvas package. The Docker installation no longer requests Poppler or GnuPG. The real two-page, two-column menu and OCR browser workflow passed locally. The exact candidate scan determines which OS packages were removed. [PDF.js Node distribution](https://github.com/mozilla/pdfjs-dist)
- Compose drops process capabilities and prevents privilege escalation. The application still runs as the unprivileged Node user.
- Every PR builds and scans its image, records the scanner database timestamp and SBOM, and reloads the exported archive for a clean install. The required `verify` job enforces zero HIGH and CRITICAL findings. Full scan evidence stays available when the check fails.
- The archive test stages and recovers an owned receipt, restarts the application, replaces the container, and signs into a separate restored database. Backup keys and test credentials stay outside the distributed archive.
