#!/usr/bin/env bash
# Writes the media the end-to-end specs open, to crates/media-core/tests/fixtures/video/:
#
# - vp9-opus.webm: 10 s of 320x180 VP9 at 25 fps with an Opus tone, a keyframe every second. Every
#   webview plays it, so the playback, precise-cut, cancel and converter specs use it.
# - audio-first.webm: the same codecs, 4 s, with the audio starting half a second before the video,
#   so the time-origin spec runs where H.264 does not play (Linux without gst-libav).
# - tagged-cover.flac: 3 s of tone with a title, an artist and cover art, for FLAC to MP3.
#
# Usage: bash scripts/fixtures/generate-e2e-media-fixtures.sh [path/to/dtk-ffmpeg-video]
# Uses only encoders the app's own LGPL video sidecar has (libvpx-vp9, libopus, flac, mjpeg), so the
# default is that sidecar as fetched by `pnpm ffmpeg:fetch`. Run once and commit the results; CI
# never runs this.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/../.."
OUT="$ROOT/crates/media-core/tests/fixtures/video"

if [ $# -ge 1 ]; then
  FF="$1"
else
  triple="$(rustc --print host-tuple)"
  ext=""
  case "$triple" in *windows*) ext=".exe" ;; esac
  FF="$ROOT/src-tauri/binaries/dtk-ffmpeg-video-$triple$ext"
fi
[ -x "$FF" ] || { echo "No FFmpeg at $FF; run pnpm ffmpeg:fetch or pass a path." >&2; exit 1; }

mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ff() { "$FF" -hide_banner -nostdin -loglevel error -y "$@"; }

VP9=(-c:v libvpx-vp9 -deadline good -cpu-used 4 -row-mt 1 -crf 45 -b:v 0
  -g 25 -keyint_min 25 -pix_fmt yuv420p)
OPUS=(-c:a libopus -b:a 24k -ac 1)

ff -filter_complex "testsrc2=s=320x180:r=25:d=10[v];sine=f=440:d=10[a]" \
  -map "[v]" -map "[a]" "${VP9[@]}" "${OPUS[@]}" "$OUT/vp9-opus.webm"

# The video is shifted by half a second against audio that starts at zero.
ff -filter_complex "testsrc2=s=320x180:r=25:d=4" "${VP9[@]}" "$TMP/video.webm"
ff -filter_complex "sine=f=440:d=4.5" "${OPUS[@]}" "$TMP/audio.webm"
ff -itsoffset 0.5 -i "$TMP/video.webm" -i "$TMP/audio.webm" \
  -map 0:v -map 1:a -c copy "$OUT/audio-first.webm"

# The cover is encoded in the same run (the sidecar has no JPEG demuxer): one 64x64 frame.
ff -filter_complex "sine=f=330:d=3:sample_rate=22050[a];testsrc2=s=64x64:r=1:d=1[v]" \
  -map "[a]" -map "[v]" -c:a flac -c:v mjpeg -disposition:v attached_pic \
  -metadata title="Harbour Session" -metadata artist="Night Owls" "$OUT/tagged-cover.flac"

ls -la "$OUT/vp9-opus.webm" "$OUT/audio-first.webm" "$OUT/tagged-cover.flac"
