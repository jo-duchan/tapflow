#!/bin/bash
# Build the committed macOS `bin/emulator-encoder` from `src/emulator-encoder.swift`, and record it.
#
#   ./build-emulator-encoder.sh                  into bin/, then re-record
#   ./build-emulator-encoder.sh --out-dir DIR    into DIR, no record
#
# The encoder's flags live here and nowhere else: this script is one of its recorded sources, so changing a flag
# fails the freshness guard until the binary is rebuilt with it (scripts/__tests__/emulatorEncoderArtifactFresh.test.mjs).
#
# The output path is part of the build: swiftc names the module after the output's basename and the bytes depend on
# it, so --out-dir keeps the basename and only changes the directory.
set -euo pipefail
cd "$(dirname "$0")"

# No -O: with these flags and no -O, this script reproduces the committed binary byte for byte. Optimising the
# per-frame RGBA→BGRA copy is a performance change and gets its own measurement.
flags=(-framework CoreVideo -framework VideoToolbox -framework CoreMedia)

out_dir=bin
if [ "${1:-}" = "--out-dir" ]; then
  [ $# -eq 2 ] || { echo "--out-dir takes exactly one directory" >&2; exit 2; }
  out_dir="$2"
elif [ $# -gt 0 ]; then
  echo "usage: $0 [--out-dir DIR]" >&2; exit 2
fi

mkdir -p "$out_dir"
xcrun swiftc src/emulator-encoder.swift "${flags[@]}" -o "$out_dir/emulator-encoder"
chmod 755 "$out_dir/emulator-encoder"
echo "built $out_dir/emulator-encoder"

# Record in the same step that produced the binary, for the reason build-nethook.sh gives.
if [ "$out_dir" = bin ]; then
  node ../../scripts/record-emulator-encoder-artifact.mjs --after-build
fi
