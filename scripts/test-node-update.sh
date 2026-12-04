#!/usr/bin/env bash

# Tests the node.js self-update: puts the current build into an old probe image,
# starts the container the usual way and checks that the probe moves
# to the new node.js version and starts.
#
# Usage:   scripts/test-node-update.sh <image tag>
# Example: scripts/test-node-update.sh 0.39.0
#
# Needs "npm run build" and production-only node_modules ("npm ci --omit=dev").

set -euo pipefail

image="globalping/globalping-probe:$1"
root=$(cd "$(dirname "$0")/.." && pwd)

# Step 1: create a container from the old image. Docker starts it again after every exit.
# Before every start the current build replaces the app, then the usual entrypoint runs.
# The API address points to nowhere, so the probe never joins the real network.
# The release addresses point to nowhere, so the entrypoint keeps the current build.
container=$(docker create \
	--restart always \
	--add-host api.globalping.io:127.0.0.1 \
	--add-host data.jsdelivr.com:127.0.0.1 \
	--add-host api.github.com:127.0.0.1 \
	-v "$root:/bundle:ro" \
	"$image" /bin/bash -c '
		rm -rf /app \
			&& mkdir /app \
			&& cp -r /bundle/bin /bundle/dist /bundle/config /bundle/node_modules /bundle/package.json /app \
			&& cd /app \
			&& exec /bin/bash /entrypoint.sh
	')

trap 'docker rm -f "$container" > /dev/null' EXIT

# Step 2: start the container and wait until the probe updates the entrypoint and node.js (if needed)
# and tries to connect to the API. The probe exits after each update and Docker starts it again.
# The API is not reachable here, so "Connection to API failed" means the probe is running successfully.
docker start "$container" > /dev/null

for _ in $(seq 300); do
	if docker logs "$container" 2>&1 | grep 'Connection to API failed' > /dev/null; then
		break
	fi

	sleep 1
done

# Step 3: print the container log without download progress bars and connection errors.
logs=$(docker logs "$container" 2>&1)
grep -v 'Connection to API failed' <<< "$logs" | tr '\r' '\n' | grep -v -E '^#|^\s*$' || true

# Step 4: the probe must start completely.
if ! grep -q 'Connection to API failed' <<< "$logs"; then
	echo "FAIL: the probe did not try to connect to the API."
	exit 1
fi

# Step 5: the probe must want and run the node.js version from the Dockerfile.
# The Dockerfile has one line for each architecture, e.g. "FROM node:26.14.0-bookworm-slim AS base-arm64".
arch=$(docker exec "$container" dpkg --print-architecture | sed 's/armhf/arm/')
expected=v$(sed -n "s/^FROM node:\([0-9.]*\).* AS base-$arch\$/\1/p" "$root/Dockerfile")
wanted=$(grep -o 'Wanted node.js version .*' <<< "$logs" | tail -1 | awk '{ print $NF }')
current=$(grep -o 'Current node.js version .*' <<< "$logs" | tail -1 | awk '{ print $NF }')
echo "After: node $current, wanted $wanted, expected $expected"

if [ "$wanted" != "$expected" ] || [ "$current" != "$expected" ]; then
	echo "FAIL: the probe does not want or does not run the node.js version from the Dockerfile."
	exit 1
fi

# Step 6: the probe must install libatomic only in the images that do not have it.
case "$1 $arch" in
	"0.29.0 amd64") libatomic=yes ;;
	"0.29.0 arm64") libatomic=yes ;;
	"0.29.0 arm")   libatomic=no ;;
	"0.39.0 amd64") libatomic=yes ;;
	"0.39.0 arm64") libatomic=yes ;;
	"0.39.0 arm")   libatomic=no ;;
	"latest arm")   libatomic=no ;;
	*)              libatomic=any ;;
esac

installed=$(grep -q 'Installing libatomic' <<< "$logs" && echo yes || echo no)
echo "libatomic: installed $installed, expected $libatomic"

if [ "$libatomic" != any ] && [ "$installed" != "$libatomic" ]; then
	echo "FAIL: the probe installed libatomic when it must not, or did not install it when it must."
	exit 1
fi

echo "OK"
