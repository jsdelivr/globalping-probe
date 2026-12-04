#!/usr/bin/env bash

# Node.js v25+ needs libatomic. Images made for older versions do not have it.
if ls /usr/lib/*/libatomic.so.1 > /dev/null 2>&1; then
	exit 0
fi

echo "Installing libatomic..."
file="libatomic1_10.2.1-6_$(dpkg --print-architecture).deb"

curl --max-time 30 -fsSL "https://deb.debian.org/debian/pool/main/g/gcc-10/$file" -o "/tmp/$file" \
	|| curl --max-time 30 -fsSL "https://archive.debian.org/debian/pool/main/g/gcc-10/$file" -o "/tmp/$file" \
	|| exit 1

dpkg --extract "/tmp/$file" /
