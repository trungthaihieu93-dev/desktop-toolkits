// How codecs and containers are named on screen, shared by the video tools.
import type { Container } from "@/lib/ipc";

const CODEC_LABELS: Record<string, string> = {
  h264: "H.264",
  hevc: "HEVC",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  mpeg2video: "MPEG-2",
  mpeg4: "MPEG-4",
  mpeg1video: "MPEG-1",
  prores: "ProRes",
  aac: "AAC",
  mp3: "MP3",
  mp2: "MP2",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  alac: "ALAC",
  ac3: "AC-3",
  eac3: "E-AC-3",
  dts: "DTS",
};

/** How a codec is named on screen: "H.264", "MPEG-2", "AAC". */
export function codecLabel(codec: string): string {
  if (codec.startsWith("pcm_")) return "PCM";
  return CODEC_LABELS[codec] ?? codec.toUpperCase();
}

/** How a container is named on screen: "MKV", "WebM", "TS". */
export function containerLabel(container: Container): string {
  return container === "webm" ? "WebM" : container.toUpperCase();
}
