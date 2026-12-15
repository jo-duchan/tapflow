#!/bin/bash
# Build the committed macOS Swift helpers in `bin/` from `src/<name>.swift`, and record them.
#
#   ./build-swift-helpers.sh                      all four, into bin/, then re-record
#   ./build-swift-helpers.sh screencapture-helper one, into bin/, then re-record
#   ./build-swift-helpers.sh --out-dir DIR NAME   one, into DIR, no record (ScreenCaptureStreamer's dev build)
#   ./build-swift-helpers.sh --print-flags NAME   one helper's flags, one per line (scripts/ios-helper-bench.mjs)
#
# Each helper's flags live here and nowhere else: this script is one of every helper's recorded sources,
# so changing a flag fails the freshness guard until the binaries are rebuilt with it
# (scripts/__tests__/swiftHelpersArtifactFresh.test.mjs).
#
# The output path is part of the build: swiftc names the module after the output's basename and the bytes
# depend on it, so --out-dir keeps the basename and only changes the directory.
set -euo pipefail
cd "$(dirname "$0")"

all=(touch-helper keyboard-helper rotation-helper screencapture-helper)

# Sets `flags` for one helper. An array, so an SDK path with a space stays one word; the SDK is read in its own
# assignment, so a failed xcrun stops the build under `set -e` instead of leaving a bare `-sdk`.
set_flags() {
  case "$1" in
    touch-helper) flags=() ;;
    keyboard-helper | rotation-helper)
      local sdk
      sdk=$(xcrun --show-sdk-path --sdk macosx)
      flags=(-sdk "$sdk") ;;
    # -O: the helper runs per frame for the whole session; unoptimised it cost ~2 points of a core more while a
    # video played (11–12% against ~10%, measured).
    screencapture-helper)
      flags=(-O -framework CoreVideo -framework ImageIO -framework VideoToolbox -framework CoreMedia -framework Metal) ;;
    *) echo "unknown helper: $1 (known: ${all[*]})" >&2; exit 2 ;;
  esac
}

if [ "${1:-}" = "--print-flags" ]; then
  [ $# -eq 2 ] || { echo "--print-flags takes exactly one helper" >&2; exit 2; }
  set_flags "$2"
  # ${flags[@]+...}: bash 3.2 (macOS) treats an empty array as unset under `set -u`.
  for f in ${flags[@]+"${flags[@]}"}; do printf '%s\n' "$f"; done
  exit 0
fi

out_dir=bin
if [ "${1:-}" = "--out-dir" ]; then
  out_dir="$2"
  shift 2
  [ $# -eq 1 ] || { echo "--out-dir builds exactly one helper" >&2; exit 2; }
fi

names=("$@")
[ ${#names[@]} -gt 0 ] || names=("${all[@]}")

mkdir -p "$out_dir"
for name in "${names[@]}"; do
  set_flags "$name"
  xcrun swiftc "src/$name.swift" ${flags[@]+"${flags[@]}"} -o "$out_dir/$name"
  chmod 755 "$out_dir/$name"
  echo "built $out_dir/$name"
done

# Record in the same step that produced the binaries, for the reason build-nethook.sh gives.
if [ "$out_dir" = bin ]; then
  node ../../scripts/record-swift-helpers-artifact.mjs --after-build "${names[@]}"
fi
