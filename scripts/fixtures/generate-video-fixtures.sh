#!/usr/bin/env bash
# Writes the committed video test files to crates/media-core/tests/fixtures/video/: small clips in
# codecs and layouts the CI runners cannot encode themselves (H.264 with B-frames, HEVC, MPEG-4 Part
# 2, AC-3, MPEG-2), plus files whose audio starts before their video.
#
# Usage: FFMPEG=/path/to/full/ffmpeg HEVC_ENCODER=hevc_mf bash scripts/fixtures/generate-video-fixtures.sh
# Needs a development FFmpeg with libx264 and an HEVC encoder (hevc_mf on Windows,
# hevc_videotoolbox on macOS). Such a build is only a tool here: the files it writes are test data,
# and nothing from it ships with the app. Run once and commit the results; CI never runs this.
set -euo pipefail

FF="${FFMPEG:-ffmpeg}"
HEVC="${HEVC_ENCODER:-hevc_mf}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/../../crates/media-core/tests/fixtures/video"
mkdir -p "$OUT"
ff() { "$FF" -hide_banner -nostdin -loglevel error -y "$@"; }

# Four seconds of 320x240 at 25 fps with a tone; a keyframe every 25 frames (one a second).
SRC=(-filter_complex "testsrc2=s=320x240:r=25:d=4[v];sine=f=440:d=4[a]" -map "[v]" -map "[a]")
X264=(-c:v libx264 -preset veryfast -crf 30 -g 25 -keyint_min 25 -sc_threshold 0 -bf 2 -pix_fmt yuv420p)

ff "${SRC[@]}" "${X264[@]}" -c:a aac -b:a 64k "$OUT/h264-bframes.mp4"
ff -i "$OUT/h264-bframes.mp4" -c copy "$OUT/h264-bframes.mkv"
ff -i "$OUT/h264-bframes.mp4" -c copy "$OUT/h264-bframes.ts"
# B-frames without an edit list: the first frame's time is two frames after zero.
ff -i "$OUT/h264-bframes.mp4" -c copy -use_editlist 0 "$OUT/h264-no-editlist.mp4"

# Audio half a second before the video, in a transport stream and in Matroska.
ff -filter_complex "testsrc2=s=320x240:r=25:d=4" "${X264[@]}" "$OUT/video-only.tmp.mkv"
ff -filter_complex "sine=f=440:d=4.5" -c:a aac -b:a 64k "$OUT/audio-only.tmp.m4a"
for ext in ts mkv; do
  ff -itsoffset 0.5 -i "$OUT/video-only.tmp.mkv" -i "$OUT/audio-only.tmp.m4a" \
    -map 0:v -map 1:a -c copy "$OUT/audio-first.$ext"
done
rm -f "$OUT"/*.tmp.*

case "$HEVC" in
  hevc_mf) HEVC_ARGS=(-pix_fmt nv12 -c:v hevc_mf -hw_encoding 1) ;;
  *) HEVC_ARGS=(-pix_fmt nv12 -c:v "$HEVC") ;;
esac
ff "${SRC[@]}" "${HEVC_ARGS[@]}" -g 25 -c:a aac -b:a 64k -tag:v hvc1 "$OUT/hevc.mp4"

ff "${SRC[@]}" -c:v mpeg4 -q:v 20 -g 25 -c:a libmp3lame -b:a 64k "$OUT/mpeg4-mp3.avi"
ff "${SRC[@]}" "${X264[@]}" -c:a ac3 -b:a 96k "$OUT/h264-ac3.mkv"
ff "${SRC[@]}" -c:v mpeg2video -q:v 20 -g 25 -bf 2 -c:a mp2 -b:a 96k "$OUT/mpeg2-mp2.ts"

ls -la "$OUT"
