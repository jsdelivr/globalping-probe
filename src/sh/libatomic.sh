#!/usr/bin/env bash

# Node.js v25+ needs libatomic. Images made for older versions do not have it.
if ls /usr/lib/*/libatomic.so.1 > /dev/null 2>&1; then
	exit 0
fi

echo "Installing libatomic..."
dpkg --extract "$(dirname "$0")/libatomic1_10.2.1-6_$(dpkg --print-architecture).deb" /
