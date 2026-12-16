#!/usr/bin/env bash
# Checks that a sidecar binary is the pinned LGPL FFmpeg media-core expects, with the components
# its variant needs, and that it depends only on operating-system libraries.
#
# Usage: bash scripts/ffmpeg/smoke-test-ffmpeg.sh <path-to-sidecar> [audio|video]
#   audio (default): the MP3 splitter's dtk-ffmpeg.
#   video: the video tools' dtk-ffmpeg-video. Also encodes, decodes and cuts small test files,
#     including a lossless cut in every container the video splitter keeps.
set -euo pipefail

BIN="${1:?usage: smoke-test-ffmpeg.sh <path-to-sidecar> [audio|video]}"
VARIANT="${2:-audio}"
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

has() { # $1 = listing flag, $2 = component name as the listing prints it
  # -bsfs prints bare names; the other listings print flags first and the name second.
  local column=2
  [ "$1" = -bsfs ] && column=1
  "$BIN" -hide_banner "$1" 2>/dev/null | awk -v c="$column" '{print $c}' | tr -d '\r' | grep -qxF "$2"
}
expect() { # $1 = listing flag, $2 = label, then names
  local flag="$1" label="$2"
  shift 2
  for name in "$@"; do
    if has "$flag" "$name"; then pass "$label $name"; else fail "missing $label $name"; fi
  done
}

case "$VARIANT" in
  audio)
    expect -muxers muxer mp3 nut segment framecrc ffmetadata null s16le
    expect -demuxers demuxer mp3 nut
    expect -decoders decoder mp3float mjpeg png
    expect -encoders encoder pcm_s16le
    expect -filters filter silencedetect
    ;;
  video)
    expect -muxers muxer mp4 mov ipod webm matroska mpegts avi mp3 wav flac ogg opus null nut \
      segment framecrc ffmetadata s16le image2pipe
    expect -demuxers demuxer "mov,mp4,m4a,3gp,3g2,mj2" "matroska,webm" avi mpegts wav flac ogg \
      mp3 aac nut
    expect -decoders decoder h264 hevc vp8 vp9 libdav1d mpeg4 mpeg2video aac mp3float mp3 \
      mp2float mp2 opus vorbis flac ac3 eac3 mjpeg png
    expect -encoders encoder libvpx-vp9 libsvtav1 libopus aac flac pcm_s16le pcm_s24le \
      libmp3lame mjpeg wrapped_avframe
    expect -filters filter scale format fps aresample aformat trim atrim setpts color testsrc2 \
      sine silencedetect
    # Bitstream filters the muxers select automatically; remux depends on them.
    expect -bsfs "bitstream filter" aac_adtstoasc vp9_superframe h264_mp4toannexb hevc_mp4toannexb
    case "$(uname -s)" in
      Linux) expect -encoders encoder h264_vaapi hevc_vaapi ;;
      Darwin) expect -encoders encoder h264_videotoolbox hevc_videotoolbox ;;
      *) expect -encoders encoder h264_mf hevc_mf ;;
    esac
    ;;
  *)
    fail "unknown variant $VARIANT"
    ;;
esac

# Only operating-system libraries may be linked. A missing inspection tool fails the check.
# The video sidecar on Linux also needs the system's libva for hardware encoding.
case "$(uname -s)" in
  Linux) tool=ldd ;;
  Darwin) tool=otool ;;
  # llvm-objdump reads both x64 and arm64 Windows executables; GNU objdump may not.
  *) if command -v llvm-objdump >/dev/null 2>&1; then tool=llvm-objdump; else tool=objdump; fi ;;
esac
linux_system='linux-vdso\.so|linux-gate\.so|/lib.*/ld-linux|ld-linux|libc\.so|libm\.so|libz\.so|libpthread\.so|libdl\.so|librt\.so'
if [ "$VARIANT" = video ]; then
  # libdrm comes with libva-drm, as a dependency of the system package.
  linux_system="$linux_system|libva\\.so\\.2|libva-drm\\.so\\.2|libdrm\\.so\\.2"
fi
if ! command -v "$tool" >/dev/null 2>&1; then
  fail "cannot inspect linked libraries: $tool is not installed"
  extra="(not checked)"
else
case "$(uname -s)" in
  Linux)
    extra="$(ldd "$BIN" | awk '{print $1}' | grep -vE "^($linux_system)" || true)"
    ;;
  Darwin)
    extra="$(otool -L "$BIN" | tail -n +2 | awk '{print $1}' \
      | grep -vE '^/usr/lib/libSystem\.B\.dylib$|^/usr/lib/libz\.1\.dylib$|^/usr/lib/libc\+\+\.1\.dylib$|^/System/Library/Frameworks/' || true)"
    ;;
  MINGW* | CLANG* | UCRT* | MSYS* | CYGWIN*)
    extra="$("$tool" -p "$BIN" | awk '/DLL Name:/ {print tolower($3)}' \
      | grep -vE '^(kernel32|user32|advapi32|bcrypt|shell32|ole32|oleaut32|ws2_32|msvcrt|ucrtbase|mfplat|mfuuid|strmiids|api-ms-win-[a-z0-9-]+)\.dll$' || true)"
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

if [ "$VARIANT" = video ]; then
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  ff() { "$BIN" -hide_banner -nostdin -loglevel error -y "$@"; }
  # frames <file>: decoded video frames, or audio frames when the file has no video.
  frames() {
    "$BIN" -hide_banner -nostdin -i "$1" -f null - 2>&1 | tr '\r' '\n' \
      | grep -oE 'frame= *[0-9]+' | tail -1 | grep -oE '[0-9]+' || echo 0
  }
  packets() { # packets <file>: packets of the first stream, counted without decoding
    "$BIN" -hide_banner -nostdin -loglevel error -i "$1" -map 0:0 -c copy -f framecrc - 2>/dev/null \
      | grep -cvE '^#' || true
  }
  src='testsrc2=s=320x240:r=25:d=4[v];sine=f=440:d=4[a]'
  run() { # $1 = label, then the ffmpeg arguments
    local label="$1"
    shift
    if ff "$@" 2>"$WORK/err.txt"; then pass "$label"; else fail "$label: $(tail -3 "$WORK/err.txt")"; fi
  }
  run "encode VP9 and Opus to WebM" -filter_complex "$src" -map "[v]" -map "[a]" -g 10 \
    -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -c:a libopus "$WORK/vp9.webm"
  run "encode AV1 to MKV" -filter_complex "$src" -map "[v]" -map "[a]" -g 10 \
    -c:v libsvtav1 -preset 12 -c:a aac "$WORK/av1.mkv"
  run "encode MP3" -filter_complex 'sine=f=440:d=2' -c:a libmp3lame "$WORK/a.mp3"
  run "encode M4A" -filter_complex 'sine=f=440:d=2' -c:a aac "$WORK/a.m4a"
  run "encode FLAC" -filter_complex 'sine=f=440:d=2' -c:a flac "$WORK/a.flac"
  n="$(frames "$WORK/av1.mkv")"
  if [ "$n" -ge 90 ]; then pass "AV1 decodes ($n frames)"; else fail "AV1 decoded $n frames"; fi
  n="$(frames "$WORK/vp9.webm")"
  if [ "$n" -ge 90 ]; then pass "VP9 decodes ($n frames)"; else fail "VP9 decoded $n frames"; fi

  # A lossless cut in every container the video splitter keeps. Each source uses a codec this
  # build can encode and the container can hold. The TS source holds AAC audio only, because no
  # video codec a transport stream holds has a software encoder here.
  run "source MP4 (VP9)" -filter_complex "$src" -map "[v]" -map "[a]" -g 10 -c:v libvpx-vp9 \
    -deadline realtime -cpu-used 8 -c:a aac "$WORK/src.mp4"
  run "source MOV (MJPEG)" -filter_complex "$src" -map "[v]" -map "[a]" -c:v mjpeg -c:a aac "$WORK/src.mov"
  run "source MKV (AV1)" -i "$WORK/av1.mkv" -c copy "$WORK/src.mkv"
  run "source WebM (VP9)" -i "$WORK/vp9.webm" -c copy "$WORK/src.webm"
  run "source AVI (MJPEG)" -filter_complex "$src" -map "[v]" -map "[a]" -c:v mjpeg -c:a libmp3lame "$WORK/src.avi"
  run "source TS (AAC)" -filter_complex 'sine=f=440:d=4' -c:a aac "$WORK/src.ts"
  for ext in mp4 mov mkv webm avi ts; do
    run "lossless cut keeps $ext" -ss 2 -i "$WORK/src.$ext" -t 1 -map 0 -c copy \
      -avoid_negative_ts make_zero "$WORK/cut.$ext"
    n="$(packets "$WORK/cut.$ext")"
    if [ "$n" -gt 0 ]; then pass "$ext cut reads back ($n packets)"; else fail "$ext cut reads back empty"; fi
  done
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed for $BIN" >&2
  exit 1
fi
echo "all checks passed for $BIN"
