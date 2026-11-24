#!/usr/bin/env bash
set -euo pipefail
[[ "$EUID" -eq 0 ]] || { echo 'Run with sudo or Azure RunShellScript.' >&2; exit 1; }
revision="${1:?Supply the reviewed full commit SHA from this repository}"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || { echo 'A full 40-character commit SHA is required.' >&2; exit 1; }
mode="${2:-}"
[[ -z "$mode" || "$mode" == --native-redis ]] || { echo 'Supported option: --native-redis' >&2; exit 1; }
[[ -f /opt/doan/deploy-agent/config.json ]] || { echo 'Existing Azure updater configuration required.' >&2; exit 1; }
read -r account container < <(python3 -c 'import json; c = json.load(open("/opt/doan/deploy-agent/config.json")); print(c["account"], c.get("container", "releases"))')
[[ "$account" =~ ^[a-z0-9]{3,24}$ ]] || { echo 'Invalid existing storage account.' >&2; exit 1; }
[[ "$container" =~ ^[a-z0-9][a-z0-9-]{2,62}$ ]] || { echo 'Invalid existing storage container.' >&2; exit 1; }
temporary="$(mktemp -d /tmp/doan-startup.XXXXXXXX)"
trap 'rm -rf -- "$temporary"' EXIT
chmod 700 "$temporary"

# The source repository is private, so files are not fetched from GitHub. The staging bootstrap
# workflow publishes bootstrap/<SHA>.tar.gz to the private release container, and the VM reads it
# with its managed identity, the same authenticated channel the updater uses for release packages.
files=(infra/azure/install-auto-update.sh infra/azure/deploy_agent.py infra/no-docker/linux/start.sh infra/no-docker/linux/wait-health.sh)
if [[ "$mode" == --native-redis ]]; then
  files+=(infra/azure/install-native-redis.sh infra/azure/configure_native_redis.py)
fi
bundled=(REVISION infra/azure/install-auto-update.sh infra/azure/deploy_agent.py infra/no-docker/linux/start.sh
  infra/no-docker/linux/wait-health.sh infra/azure/install-native-redis.sh infra/azure/configure_native_redis.py)

token_json="$(curl --fail --silent --show-error --max-time 15 --header 'Metadata: true' \
  'http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https%3A%2F%2Fstorage.azure.com%2F')"
token="$(sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p' <<<"$token_json")"
[[ -n "$token" ]] || { echo 'VM managed identity token unavailable.' >&2; exit 1; }
# Keep the bearer token out of the process list.
printf 'Authorization: Bearer %s\nx-ms-version: 2023-11-03\n' "$token" > "$temporary/headers"
unset token token_json

fetch() {
  curl --fail --silent --show-error --proto '=https' --tlsv1.2 --max-time 120 --header "@$temporary/headers" \
    "https://$account.blob.core.windows.net/$container/bootstrap/$1" --output "$2"
}
fetch "$revision.tar.gz" "$temporary/bundle.tar.gz" \
  || { echo "Staging bootstrap bundle for $revision not found; run the staging bootstrap workflow for this SHA." >&2; exit 1; }
fetch "$revision.sha256" "$temporary/bundle.sha256"
rm -f -- "$temporary/headers"

expected="$(tr -d '[:space:]' < "$temporary/bundle.sha256")"
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo 'Invalid bundle checksum.' >&2; exit 1; }
actual="$(sha256sum "$temporary/bundle.tar.gz" | cut -d ' ' -f 1)"
[[ "$actual" == "$expected" ]] || { echo 'Bundle checksum mismatch.' >&2; exit 1; }
listed="$(tar -tzf "$temporary/bundle.tar.gz" | LC_ALL=C sort)"
[[ "$listed" == "$(printf '%s\n' "${bundled[@]}" | LC_ALL=C sort)" ]] || { echo 'Unexpected bundle contents.' >&2; exit 1; }
mkdir "$temporary/source"
tar -xzf "$temporary/bundle.tar.gz" -C "$temporary/source" --no-same-owner --no-same-permissions
[[ "$(cat "$temporary/source/REVISION")" == "$revision" ]] || { echo 'Bundle revision mismatch.' >&2; exit 1; }
for file in "${files[@]}"; do
  [[ -f "$temporary/source/$file" && ! -L "$temporary/source/$file" ]] || { echo "Missing $file in bundle." >&2; exit 1; }
done

if [[ "$mode" == --native-redis ]]; then
  bash "$temporary/source/infra/azure/install-native-redis.sh"
fi
bash "$temporary/source/infra/azure/install-auto-update.sh" "$account"
