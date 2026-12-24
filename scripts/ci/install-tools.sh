#!/usr/bin/env bash
set -euo pipefail
destination="$1"
mkdir -p "$destination"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
install_release() {
  local binary="$1" location="$2" digest="$3"
  curl --fail --silent --show-error --location --retry 3 --max-time 120 "$location" -o "$scratch/tool.tar.gz"
  printf '%s  %s\n' "$digest" "$scratch/tool.tar.gz" | sha256sum --check --status
  tar -xzf "$scratch/tool.tar.gz" -C "$destination" "$binary"
}
case "$2" in
  integrity)
    install_release actionlint https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
    install_release gitleaks https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
    ;;
  image)
    install_release trivy https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6
    ;;
  *) exit 2 ;;
esac
