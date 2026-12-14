#!/usr/bin/env bash
# Checks that a sidecar binary is the pinned, LGPL, audio-only FFmpeg media-core expects, and
# that it depends only on operating-system libraries.
#
# Usage: bash scripts/ffmpeg/smoke-test-ffmpeg.sh <path-to-dtk-ffmpeg>
set -euo pipefail

BIN="${1:?usage: smoke-test-ffmpeg.sh <path-to-dtk-ffmpeg>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=/dev/null
source "$HERE/ffmpeg-version.conf"
failures=0
fail() { echo "FAIL: $*" >&2; failures=$((failures + 1)); }
pass() { echo "ok:   $*"; }

version="$("$BIN" -hide_banner -version)"
first_line="$(head -1 <<<"$version")"
if grep -q "^ffmpeg version $FFMPEG_VERSION\b" <<<"$first_line"; then
  pass "version $FFMPEG_VERSION"
else
  fail "expected version $FFMPEG_VERSION, got: $first_line"
fi
config="$(grep '^configuration:' <<<"$version" || true)"
for forbidden in --enable-gpl --enable-nonfree --enable-version3; do
  if grep -q -- "$forbidden" <<<"$config"; then fail "built with $forbidden"; else pass "no $forbidden"; fi
done

licence="$("$BIN" -hide_banner -L)"
if grep -q "Lesser General Public" <<<"$licence" && grep -q "version 2.1" <<<"$licence"; then
  pass "LGPL 2.1 or later"
else
  fail "licence is not LGPL 2.1 or later"
fi

has() { # $1 = listing flag, $2 = component name
  "$BIN" -hide_banner "$1" 2>/dev/null | awk '{print $2}' | grep -qx "$2"
}
for muxer in mp3 nut segment framecrc ffmetadata null s16le; do
  if has -muxers "$muxer"; then pass "muxer $muxer"; else fail "missing muxer $muxer"; fi
done
for demuxer in mp3 nut; do
  if has -demuxers "$demuxer"; then pass "demuxer $demuxer"; else fail "missing demuxer $demuxer"; fi
done
for decoder in mp3float mjpeg png; do
  if has -decoders "$decoder"; then pass "decoder $decoder"; else fail "missing decoder $decoder"; fi
done
if has -encoders pcm_s16le; then pass "encoder pcm_s16le"; else fail "missing encoder pcm_s16le"; fi
if has -filters silencedetect; then pass "filter silencedetect"; else fail "missing filter silencedetect"; fi

# Only operating-system libraries may be linked. A missing inspection tool fails the check.
case "$(uname -s)" in
  Linux) tool=ldd ;;
  Darwin) tool=otool ;;
  # llvm-objdump reads both x64 and arm64 Windows executables; GNU objdump may not.
  *) if command -v llvm-objdump >/dev/null 2>&1; then tool=llvm-objdump; else tool=objdump; fi ;;
esac
if ! command -v "$tool" >/dev/null 2>&1; then
  fail "cannot inspect linked libraries: $tool is not installed"
  extra="(not checked)"
else
case "$(uname -s)" in
  Linux)
    extra="$(ldd "$BIN" | awk '{print $1}' \
      | grep -vE '^(linux-vdso\.so|linux-gate\.so|/lib.*/ld-linux|ld-linux|libc\.so|libm\.so|libz\.so|libpthread\.so|libdl\.so|librt\.so)' || true)"
    ;;
  Darwin)
    extra="$(otool -L "$BIN" | tail -n +2 | awk '{print $1}' \
      | grep -vE '^/usr/lib/libSystem\.B\.dylib$|^/usr/lib/libz\.1\.dylib$|^/System/Library/Frameworks/' || true)"
    ;;
  MINGW* | CLANG* | UCRT* | MSYS* | CYGWIN*)
    extra="$("$tool" -p "$BIN" | awk '/DLL Name:/ {print tolower($3)}' \
      | grep -vE '^(kernel32|user32|advapi32|bcrypt|shell32|ole32|ws2_32|msvcrt|ucrtbase|api-ms-win-[a-z0-9-]+)\.dll$' || true)"
    ;;
  *)
    extra="unknown system $(uname -s)"
    ;;
esac
fi
if [ -z "$extra" ]; then
  pass "links only system libraries"
elif [ "$extra" != "(not checked)" ]; then
  fail "links non-system libraries: $extra"
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed for $BIN" >&2
  exit 1
fi
echo "all checks passed for $BIN"
