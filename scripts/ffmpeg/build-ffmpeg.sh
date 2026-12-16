#!/usr/bin/env bash
# Builds a bundled FFmpeg sidecar for one target from the pinned, signature-verified source.
#
# Usage: bash scripts/ffmpeg/build-ffmpeg.sh <rust-target-triple> <output-dir> [audio|video] [<deps-prefix>]
#   audio (default): the MP3 splitter's sidecar, dtk-ffmpeg, from configure-flags.txt.
#   video: the video tools' sidecar, dtk-ffmpeg-video, from configure-flags-video.txt, linked
#     against the libraries build-deps.sh installed under <deps-prefix>, plus the target's
#     operating-system encoders.
# Runs on Linux, macOS, and MSYS2 (MINGW64 or CLANGARM64) on Windows. Needs: curl, gpg, tar, xz,
# make, a C compiler, pkg-config, and nasm on x86 targets.
# Writes: <output-dir>/<name>-<triple>[.exe] and <output-dir>/build-info-<name>-<triple>.txt
# Written for bash 3.2, the bash that macOS ships.
set -euo pipefail

TARGET="${1:?usage: build-ffmpeg.sh <rust-target-triple> <output-dir>}"
OUT="${2:?usage: build-ffmpeg.sh <rust-target-triple> <output-dir>}"
VARIANT="${3:-audio}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=/dev/null
source "$HERE/ffmpeg-version.conf"

# SHA256 of a file: GNU sha256sum, or shasum on macOS.
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

case "$VARIANT" in
  audio)
    NAME=dtk-ffmpeg
    FLAGS_FILE="$HERE/configure-flags.txt"
    REVISION="$FFMPEG_REVISION"
    ;;
  video)
    NAME=dtk-ffmpeg-video
    FLAGS_FILE="$HERE/configure-flags-video.txt"
    REVISION="$FFMPEG_VIDEO_REVISION"
    DEPS="${4:?usage: build-ffmpeg.sh <triple> <output-dir> video <deps-prefix>}"
    DEPS="$(cd "$DEPS" && pwd)"
    ;;
  *)
    echo "error: unknown variant $VARIANT (expected audio or video)" >&2
    exit 1
    ;;
esac

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"

# 1. Download and verify the source: signature by the pinned key, then the pinned SHA256.
tarball="ffmpeg-$FFMPEG_VERSION.tar.xz"
curl -sSfL -o "$tarball" "$FFMPEG_SOURCE_URL"
curl -sSfL -o "$tarball.asc" "$FFMPEG_SOURCE_URL.asc"
export GNUPGHOME="$WORK/gnupg"
mkdir "$GNUPGHOME"
# MSYS2 cannot set Unix permissions on its temporary folder; gpg then only warns.
chmod 700 "$GNUPGHOME" 2>/dev/null || true
gpg --batch --quiet --import "$HERE/ffmpeg-release-key.asc"
if ! gpg --batch --status-fd 1 --verify "$tarball.asc" "$tarball" 2>/dev/null \
  | grep -q "^\[GNUPG:\] VALIDSIG .* $FFMPEG_RELEASE_KEY_FINGERPRINT\$"; then
  echo "error: $tarball is not signed by $FFMPEG_RELEASE_KEY_FINGERPRINT" >&2
  exit 1
fi
actual_sha="$(sha256 "$tarball")"
if [ "$actual_sha" != "$FFMPEG_SOURCE_SHA256" ]; then
  echo "error: $tarball SHA256 is $actual_sha, expected $FFMPEG_SOURCE_SHA256" >&2
  exit 1
fi
tar -xJf "$tarball"
cd "ffmpeg-$FFMPEG_VERSION"

# 2. Configure: the variant's flag list, plus what the target needs.
flags=()
while IFS= read -r flag; do
  flags+=("$flag")
done < <(grep -vE '^[[:space:]]*(#|$)' "$FLAGS_FILE" | tr -d '\r')
# The video sidecar's operating-system encoders. They are not in the flags file because each
# exists on one system only.
if [ "$VARIANT" = video ]; then
  case "$TARGET" in
    *-windows-msvc) flags+=(--enable-mediafoundation --enable-encoder=h264_mf,hevc_mf) ;;
    *-apple-darwin) flags+=(--enable-videotoolbox --enable-encoder=h264_videotoolbox,hevc_videotoolbox) ;;
    *-linux-gnu) flags+=(--enable-vaapi --enable-encoder=h264_vaapi,hevc_vaapi --enable-filter=hwupload) ;;
  esac
  export PKG_CONFIG_PATH="$DEPS/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
  # LAME ships no pkg-config file, so FFmpeg finds it through the prefix's folders.
  flags+=("--extra-cflags=-I$DEPS/include" "--extra-ldflags=-L$DEPS/lib" "--pkg-config-flags=--static")
fi
# configure ignores component names it does not know, so check each one against its own lists.
unknown=0
for flag in "${flags[@]}"; do
  case "$flag" in
    --enable-muxer=* | --enable-demuxer=* | --enable-encoder=* | --enable-decoder=* | \
      --enable-parser=* | --enable-filter=* | --enable-protocol=*) ;;
    *) continue ;;
  esac
  kind="${flag#--enable-}"
  kind="${kind%%=*}"
  known=" $(./configure "--list-${kind}s" | tr -s ' \t\n' ' ') "
  for name in $(echo "${flag#*=}" | tr ',' ' '); do
    case "$known" in
      *" $name "*) ;;
      *) echo "error: configure has no $kind named $name" >&2; unknown=1 ;;
    esac
  done
done
[ "$unknown" = 0 ] || exit 1
macos_min() {
  # The app's minimum macOS version, so the sidecar never needs a newer system than the app.
  node -e 'const c=require(process.argv[1]);process.stdout.write(c.bundle?.macOS?.minimumSystemVersion??"10.13")' \
    "$ROOT/src-tauri/tauri.conf.json"
}
exe=""
case "$TARGET" in
  x86_64-unknown-linux-gnu | aarch64-unknown-linux-gnu)
    ;;
  aarch64-apple-darwin)
    min="$(macos_min)"
    flags+=("--extra-cflags=-mmacosx-version-min=$min" "--extra-ldflags=-mmacosx-version-min=$min")
    ;;
  x86_64-apple-darwin)
    min="$(macos_min)"
    flags+=(--enable-cross-compile --target-os=darwin --arch=x86_64 "--cc=clang -arch x86_64"
      "--extra-cflags=-mmacosx-version-min=$min" "--extra-ldflags=-arch x86_64 -mmacosx-version-min=$min")
    ;;
  x86_64-pc-windows-msvc | aarch64-pc-windows-msvc)
    # Link the MinGW runtime statically, so the executable needs only Windows system DLLs.
    flags+=(--target-os=mingw32 "--extra-ldflags=-static")
    [ "$VARIANT" = video ] || flags+=("--pkg-config-flags=--static")
    # MSYS2's CLANGARM64 environment has clang and no gcc, configure's default compiler.
    if [ "$TARGET" = aarch64-pc-windows-msvc ]; then
      flags+=(--cc=clang)
      export CC=clang
    fi
    exe=".exe"
    ;;
  *)
    echo "error: unsupported target $TARGET" >&2
    exit 1
    ;;
esac
./configure "${flags[@]}"

# 3. Build and strip.
jobs="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"
make -j"$jobs"
strip "ffmpeg$exe" 2>/dev/null || true
dest="$OUT/$NAME-$TARGET$exe"
cp "ffmpeg$exe" "$dest"

# 4. Record how it was built (also shipped with the release).
{
  echo "target: $TARGET"
  echo "sidecar: $NAME"
  echo "ffmpeg: $FFMPEG_VERSION (revision $REVISION)"
  echo "source: $FFMPEG_SOURCE_URL"
  echo "source sha256: $FFMPEG_SOURCE_SHA256"
  echo "built: $(date -u +%Y-%m-%dT%H:%M:%SZ) on $(uname -srm)"
  echo "compiler: $(${CC:-cc} --version 2>/dev/null | head -1 || echo unknown)"
  echo "configure: ${flags[*]}"
  [ "$VARIANT" = video ] && sed 's/^/library: /' "$DEPS/deps-versions.txt"
  echo "sha256: $(sha256 "$dest")"
} > "$OUT/build-info-$NAME-$TARGET.txt"
echo "built $dest ($(wc -c < "$dest") bytes)"
