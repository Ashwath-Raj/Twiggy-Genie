#!/usr/bin/env bash
set -euo pipefail

stage="$1"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"

base=https://deb.debian.org/debian/pool/main/e/espeak-ng
dsc=espeak-ng_1.52.0+dfsg-5.dsc
upstream=espeak-ng_1.52.0+dfsg.orig.tar.gz
patches=espeak-ng_1.52.0+dfsg-5.debian.tar.xz
for archive in "$dsc" "$upstream" "$patches"; do
  curl --fail --silent --show-error --location --retry 3 --max-time 120 "$base/$archive" -o "$archive"
done
{
  printf '%s  %s\n' 8d79bd4d12db56461ff02f7e7a4ba78b6c37b3c4cdbceefcf75cd76029883680 "$dsc"
  printf '%s  %s\n' d2a886bae3547a15c52801cb37e415230834a7ee7f9a57352b98d60454d97cea "$upstream"
  printf '%s  %s\n' d253d81d2815194e2c13c1af77b6761c43db48848ca423430b4a8c416359b813 "$patches"
} | sha256sum --check --strict
dpkg-source -x "$dsc" source
# The application writes PCM to stdout and plays it in the browser. No server audio device is used.
cmake -S source -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr/local \
  -DUSE_LIBPCAUDIO=OFF -DUSE_LIBSONIC=OFF -DUSE_MBROLA=OFF -DBUILD_SHARED_LIBS=OFF
cmake --build build --parallel 4 --target data
DESTDIR="$scratch/stage" cmake --install build
install -D "$scratch/stage/usr/local/bin/espeak-ng" "$stage/bin/espeak-ng"
mkdir -p "$stage/share/doc/espeak-ng"
cp -a "$scratch/stage/usr/local/share/espeak-ng-data" "$stage/share/"
cp "$dsc" "$upstream" "$patches" source/COPYING source/debian/copyright "$stage/share/doc/espeak-ng/"
