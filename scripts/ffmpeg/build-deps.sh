#!/usr/bin/env bash
# Builds the video sidecar's external libraries (libvpx, SVT-AV1, dav1d, Opus, LAME) as static
# libraries from the pinned, checksum-verified sources in ffmpeg-deps.conf.
#
# Usage:
#   bash scripts/ffmpeg/build-deps.sh <rust-target-triple> <prefix>
#       Builds every library for the target and installs it under <prefix>.
#   bash scripts/ffmpeg/build-deps.sh --fetch-only <dir>
#       Downloads and verifies every source tarball into <dir>, for attaching to a release.
#
# Runs natively on Linux, macOS and MSYS2 (MINGW64 or CLANGARM64) on Windows; nothing is
# cross-compiled. Needs: curl, tar, xz, make, a C compiler, pkg-config, cmake, meson, ninja, and
# nasm on x86_64. Written for bash 3.2, the bash that macOS ships.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=/dev/null
source "$HERE/ffmpeg-deps.conf"

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# fetch <url> <expected-sha256> <file>: download and verify, or fail.
fetch() {
  curl -sSfL --retry 5 --retry-all-errors --retry-delay 2 -o "$3" "$1"
  local actual
  actual="$(sha256 "$3")"
  if [ "$actual" != "$2" ]; then
    echo "error: $3 SHA256 is $actual, expected $2" >&2
    exit 1
  fi
}

LIBS="libvpx svtav1 dav1d opus lame"
tarball_name() {
  case "$1" in
    libvpx) echo "libvpx-$LIBVPX_VERSION.tar.gz" ;;
    svtav1) echo "SVT-AV1-v$SVTAV1_VERSION.tar.gz" ;;
    dav1d) echo "dav1d-$DAV1D_VERSION.tar.xz" ;;
    opus) echo "opus-$OPUS_VERSION.tar.gz" ;;
    lame) echo "lame-$LAME_VERSION.tar.gz" ;;
  esac
}
fetch_lib() { # <lib> <dir>
  local name
  name="$(tarball_name "$1")"
  case "$1" in
    libvpx) fetch "$LIBVPX_URL" "$LIBVPX_SHA256" "$2/$name" ;;
    svtav1) fetch "$SVTAV1_URL" "$SVTAV1_SHA256" "$2/$name" ;;
    dav1d) fetch "$DAV1D_URL" "$DAV1D_SHA256" "$2/$name" ;;
    opus) fetch "$OPUS_URL" "$OPUS_SHA256" "$2/$name" ;;
    lame) fetch "$LAME_URL" "$LAME_SHA256" "$2/$name" ;;
  esac
}

if [ "${1:-}" = "--fetch-only" ]; then
  DIR="${2:?usage: build-deps.sh --fetch-only <dir>}"
  mkdir -p "$DIR"
  for lib in $LIBS; do fetch_lib "$lib" "$DIR"; done
  echo "fetched and verified: $(cd "$DIR" && ls)"
  exit 0
fi

TARGET="${1:?usage: build-deps.sh <rust-target-triple> <prefix>}"
PREFIX="${2:?usage: build-deps.sh <rust-target-triple> <prefix>}"
mkdir -p "$PREFIX"
PREFIX="$(cd "$PREFIX" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
jobs="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"

# Per-target settings. VPX_TARGET is libvpx's own name for the platform.
x86=0
case "$TARGET" in
  x86_64-unknown-linux-gnu) VPX_TARGET=x86_64-linux-gcc; x86=1 ;;
  aarch64-unknown-linux-gnu) VPX_TARGET=arm64-linux-gcc ;;
  aarch64-apple-darwin) VPX_TARGET=arm64-darwin20-gcc ;;
  x86_64-apple-darwin) VPX_TARGET=x86_64-darwin20-gcc; x86=1 ;;
  x86_64-pc-windows-msvc) VPX_TARGET=x86_64-win64-gcc; x86=1 ;;
  aarch64-pc-windows-msvc) VPX_TARGET=arm64-win64-gcc; export CC=clang CXX=clang++ ;;
  *) echo "error: unsupported target $TARGET" >&2; exit 1 ;;
esac
case "$TARGET" in
  *-apple-darwin)
    # The app's minimum macOS version, so no library needs a newer system than the app.
    min="$(node -e 'const c=require(process.argv[1]);process.stdout.write(c.bundle?.macOS?.minimumSystemVersion??"10.13")' \
      "$ROOT/src-tauri/tauri.conf.json")"
    export MACOSX_DEPLOYMENT_TARGET="$min"
    export CFLAGS="${CFLAGS:-} -mmacosx-version-min=$min"
    export LDFLAGS="${LDFLAGS:-} -mmacosx-version-min=$min"
    ;;
esac
# Position-independent code on Linux and macOS, where the libraries are linked into a PIE.
# Windows code is always position independent, and MinGW warns about the flag.
case "$TARGET" in
  *-windows-*) export CFLAGS="${CFLAGS:-} -O2" ;;
  *) export CFLAGS="${CFLAGS:-} -O2 -fPIC" ;;
esac
export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"

unpack() { # <lib> -> prints the source directory
  fetch_lib "$1" "$WORK" >&2
  local name
  name="$(tarball_name "$1")"
  mkdir -p "$WORK/src-$1"
  tar -xf "$WORK/$name" -C "$WORK/src-$1" --strip-components=1
  echo "$WORK/src-$1"
}

# libvpx: VP9 encoding only. FFmpeg's own decoders handle VP8 and VP9.
src="$(unpack libvpx)"
(
  cd "$src"
  as_flag=""
  [ "$x86" = 1 ] && as_flag="--as=nasm"
  ./configure --prefix="$PREFIX" --target="$VPX_TARGET" $as_flag \
    --enable-static --disable-shared --enable-pic \
    --disable-examples --disable-tools --disable-docs --disable-unit-tests \
    --disable-vp8 --disable-vp9-decoder --enable-vp9-encoder
  make -j"$jobs"
  make install
)

# SVT-AV1: the encoder library only.
src="$(unpack svtav1)"
cmake_extra=""
case "$TARGET" in
  *-apple-darwin) cmake_extra="-DCMAKE_OSX_DEPLOYMENT_TARGET=$MACOSX_DEPLOYMENT_TARGET" ;;
esac
cmake -S "$src" -B "$WORK/build-svtav1" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_INSTALL_LIBDIR=lib \
  -DBUILD_SHARED_LIBS=OFF -DBUILD_APPS=OFF -DBUILD_TESTING=OFF $cmake_extra
cmake --build "$WORK/build-svtav1" -j "$jobs"
cmake --install "$WORK/build-svtav1"

# dav1d: the AV1 decoder.
src="$(unpack dav1d)"
meson setup "$WORK/build-dav1d" "$src" --prefix="$PREFIX" --libdir=lib --buildtype=release \
  --default-library=static -Denable_tools=false -Denable_tests=false
ninja -C "$WORK/build-dav1d"
ninja -C "$WORK/build-dav1d" install

# Opus. On Windows on Arm, Opus cannot detect CPU features at run time, so it uses the Arm code
# every Windows on Arm CPU supports (--disable-rtcd).
src="$(unpack opus)"
opus_extra=""
if [ "$TARGET" = aarch64-pc-windows-msvc ]; then opus_extra="--disable-rtcd"; fi
(
  cd "$src"
  ./configure --prefix="$PREFIX" --enable-static --disable-shared --with-pic \
    --disable-doc --disable-extra-programs $opus_extra
  make -j"$jobs"
  make install
)

# LAME: the encoder library only, since FFmpeg decodes MP3 itself; without --disable-decoder,
# LAME's configure requires libmpg123. LAME ships no pkg-config file; build-ffmpeg.sh passes the
# prefix's include and lib folders instead.
# Newer compilers default to C23 and reject an old pointer mismatch in LAME's tag code, which the
# encoder library never runs; build it as C17 and keep that check a warning.
src="$(unpack lame)"
(
  cd "$src"
  CFLAGS="$CFLAGS -std=gnu17 -Wno-error=incompatible-pointer-types" ./configure --prefix="$PREFIX" --enable-static --disable-shared --with-pic \
    --disable-frontend --disable-gtktest --disable-decoder
  make -j"$jobs"
  make install
)

{
  echo "libvpx $LIBVPX_VERSION $LIBVPX_SHA256"
  echo "SVT-AV1 $SVTAV1_VERSION $SVTAV1_SHA256"
  echo "dav1d $DAV1D_VERSION $DAV1D_SHA256"
  echo "opus $OPUS_VERSION $OPUS_SHA256"
  echo "lame $LAME_VERSION $LAME_SHA256"
} > "$PREFIX/deps-versions.txt"
echo "built the video sidecar's libraries into $PREFIX"
