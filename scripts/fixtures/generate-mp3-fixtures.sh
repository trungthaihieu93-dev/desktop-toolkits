#!/usr/bin/env bash
# Regenerates the MP3 fixtures in crates/media-core/tests/fixtures/.
#
# Needs a full FFmpeg build with the libmp3lame encoder (the app's bundled FFmpeg has no MP3
# encoder, so fixtures are generated once and committed). Usage:
#   FFMPEG=/path/to/ffmpeg bash scripts/fixtures/generate-mp3-fixtures.sh
set -euo pipefail

FFMPEG="${FFMPEG:-ffmpeg}"
OUT="$(cd "$(dirname "$0")/../.." && pwd)/crates/media-core/tests/fixtures"
mkdir -p "$OUT"

ff() { "$FFMPEG" -hide_banner -loglevel error -nostdin -y "$@"; }

# Audio whose loudness changes over time, so VBR frames differ in size.
music() { # $1 = seconds, $2 = sample rate
  echo "sine=frequency=330:sample_rate=$2:duration=$1,volume='0.25+0.2*sin(2*PI*t/3)':eval=frame[a];
anoisesrc=color=pink:amplitude=0.08:sample_rate=$2:duration=$1:seed=7[b];
[a][b]amix=inputs=2:normalize=0"
}
silence() { echo "anullsrc=r=$2:cl=mono,atrim=duration=$1"; }

# 1. CBR 44.1 kHz stereo, 8 s, ID3v2 tags and cover art (cover rendered to a still PNG first).
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ff -f lavfi -i "color=c=0x2563eb:s=64x64,format=rgb24" -frames:v 1 "$TMP/cover.png"
ff -i "$TMP/cover.png" \
  -f lavfi -i "$(music 8 44100),aformat=channel_layouts=stereo" \
  -map 1:a -map 0:v -c:a libmp3lame -b:a 128k -c:v copy -disposition:v attached_pic \
  -id3v2_version 3 -metadata title="Harbour Session" -metadata artist="Night Owls" \
  -metadata album="Live at the Harbour" -metadata:s:v title="Album cover" -metadata:s:v comment="Cover (front)" \
  "$OUT/cbr-44k-stereo-tagged.mp3"

# 2. VBR 44.1 kHz stereo, 8 s, with a Xing header.
ff -f lavfi -i "$(music 8 44100),aformat=channel_layouts=stereo" -c:a libmp3lame -q:a 4 \
  -metadata title="VBR with header" "$OUT/vbr-44k-xing.mp3"

# 3. VBR 44.1 kHz stereo, 8 s, without a Xing header (duration must be measured).
ff -f lavfi -i "$(music 8 44100),aformat=channel_layouts=stereo" -c:a libmp3lame -q:a 4 \
  -write_xing 0 -metadata title="VBR without header" "$OUT/vbr-44k-no-xing.mp3"

# 4. MPEG-2 Layer III: 22.05 kHz mono, 6 s (576 samples per frame).
ff -f lavfi -i "$(music 6 22050)" -c:a libmp3lame -b:a 48k "$OUT/mpeg2-22k-mono.mp3"

# 5. Three tones separated by two 2 s silences: 3 + 2 + 3 + 2 + 3 = 13 s.
ff -f lavfi -i "$(music 3 44100),aformat=channel_layouts=mono" \
  -f lavfi -i "$(silence 2 44100)" \
  -filter_complex "[0][1][0][1][0]concat=n=5:v=0:a=1" -c:a libmp3lame -b:a 96k \
  "$OUT/three-tones.mp3"

# 6. Silence at both ends: 2 s silence, 3 s tone, 2 s silence, 3 s tone, 2 s silence.
ff -f lavfi -i "$(silence 2 44100)" \
  -f lavfi -i "$(music 3 44100),aformat=channel_layouts=mono" \
  -filter_complex "[0][1][0][1][0]concat=n=5:v=0:a=1" -c:a libmp3lame -b:a 96k \
  "$OUT/edge-silence.mp3"

# 7. 30 s, low bitrate mono (for many-segment and cancellation tests).
ff -f lavfi -i "$(music 30 44100),aformat=channel_layouts=mono" -c:a libmp3lame -b:a 32k \
  "$OUT/long-30s-mono.mp3"

# 8. Tags that contain path separators and a parent-folder reference.
ff -f lavfi -i "$(music 4 44100),aformat=channel_layouts=mono" -c:a libmp3lame -b:a 64k \
  -id3v2_version 3 -metadata title="../../evil" -metadata artist='a/b\c' -metadata album="CON" \
  "$OUT/hostile-tags.mp3"

# 9. Not an MP3: plain text with an .mp3 name.
printf 'This is not MP3 audio.\n' > "$OUT/not-an-mp3.mp3"

ls -l "$OUT"
