// What the media converter offers for a source (.design/screens/media-converter.md): output
// kinds, formats with their captions, codecs with their availability, resolutions and qualities.
// Pure functions, so the rules are testable without rendering. Rust stays the authority on what
// fits: remux offers and encoders that do not suit the source come from its plans.
import type {
  AppError,
  AudioCodec,
  AudioFormat,
  Container,
  EncoderSupport,
  Framework,
  MediaInfo,
  Quality,
  Resolution,
  VideoCodec,
  VideoFormat,
} from "@/lib/ipc";
import { codecLabel, containerLabel } from "../shared/media-labels";

export type OutputKind = "video" | "audio";

export type FormatChoice =
  | { kind: "remux"; container: Container }
  | { kind: "video"; format: VideoFormat }
  | { kind: "audio"; format: AudioFormat };

/** A remux Rust accepted for the source, with the streams it leaves out. */
export interface RemuxOffer {
  container: Container;
  leftOut: string[];
}

export interface FormatRow {
  choice: FormatChoice;
  title: string;
  caption: string;
  /** A remux: copies the streams, so it is marked "Lossless, instant". */
  lossless: boolean;
}

/** A stable key for a format choice, for React keys and element ids. */
export function formatKey(choice: FormatChoice): string {
  return choice.kind === "remux" ? `remux-${choice.container}` : `${choice.kind}-${choice.format}`;
}

export const sameFormat = (a: FormatChoice, b: FormatChoice) => formatKey(a) === formatKey(b);

/** The container a choice writes, which is also its file extension. */
export function outputContainer(choice: FormatChoice): Container {
  return choice.kind === "remux" ? choice.container : choice.format;
}

/** The output kinds a source allows: a file without video converts to audio only. */
export function outputKinds(info: MediaInfo): OutputKind[] {
  return info.video ? ["video", "audio"] : ["audio"];
}

/** The kind a remux of this source belongs to: it copies the video when there is one. */
export const remuxKind = (info: MediaInfo): OutputKind => (info.video ? "video" : "audio");

/** Containers to ask Rust about for a remux, in the order the rows show them. Rust drops the
 *  source's own container and any the streams do not fit. */
export function remuxCandidates(info: MediaInfo): Container[] {
  const all: Container[] = info.video
    ? ["mp4", "mkv", "webm"]
    : ["m4a", "mp3", "flac", "opus", "mkv"];
  return all.filter((c) => c !== info.container);
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The codecs a remux copies, in words: "H.264 and AAC". */
export function copiedCodecs(info: MediaInfo): string {
  const codecs = [
    ...(info.video ? [codecLabel(info.video.codec)] : []),
    ...new Set(info.audio.map((a) => codecLabel(a.codec))),
  ];
  return list(codecs);
}

const leftOutSentence = (leftOut: string[]) =>
  leftOut.length > 0 ? ` Leaves out: ${list(leftOut)}.` : "";

export function remuxCaption(info: MediaInfo, offer: RemuxOffer): string {
  return `Copies ${copiedCodecs(info)} unchanged.${leftOutSentence(offer.leftOut)}`;
}

/** The settings panel's note when a remux is chosen. */
export function remuxNote(info: MediaInfo, offer: RemuxOffer): string {
  const streams = info.video
    ? info.audio.length > 0
      ? `the ${codecLabel(info.video.codec)} video and ${list([...new Set(info.audio.map((a) => codecLabel(a.codec)))])} audio`
      : `the ${codecLabel(info.video.codec)} video`
    : `the ${copiedCodecs(info)} audio`;
  const settings = info.video ? "codec, resolution and quality don't" : "quality doesn't";
  return `copies ${streams} unchanged, so ${settings} apply. It takes seconds and loses nothing.${leftOutSentence(offer.leftOut)}`;
}

export const VIDEO_FORMATS: { format: VideoFormat; title: string; caption: string }[] = [
  {
    format: "mp4",
    title: "MP4",
    caption: "H.264 or HEVC video, AAC audio. Plays almost anywhere.",
  },
  {
    format: "webm",
    title: "WebM",
    caption: "VP9 or AV1 video, Opus audio. Works on every computer.",
  },
  { format: "mkv", title: "MKV", caption: "Any of those video codecs, AAC or Opus audio." },
];

export const AUDIO_FORMATS: { format: AudioFormat; title: string; caption: string }[] = [
  { format: "mp3", title: "MP3", caption: "Plays everywhere." },
  { format: "m4a", title: "AAC (M4A)", caption: "Smaller than MP3 at the same quality." },
  { format: "wav", title: "WAV", caption: "Uncompressed; very large." },
  { format: "flac", title: "FLAC", caption: "Lossless; about half the size of WAV." },
  { format: "opus", title: "Opus", caption: "Smallest at good quality." },
];

/** Formats that keep cover art, as media-core writes them. */
const HOLDS_COVER: AudioFormat[] = ["mp3", "m4a", "flac"];

/** The format rows for an output kind: the remux offers first (when this kind keeps the
 *  source's streams), then the formats. `remux` is null while Rust is still asked. */
export function formatRows(
  info: MediaInfo,
  kind: OutputKind,
  remux: RemuxOffer[] | null,
): FormatRow[] {
  const remuxRows: FormatRow[] =
    kind === remuxKind(info)
      ? (remux ?? []).map((offer) => ({
          choice: { kind: "remux", container: offer.container },
          title: `Remux to ${containerLabel(offer.container)}`,
          caption: remuxCaption(info, offer),
          lossless: true,
        }))
      : [];
  if (kind === "video") {
    return [
      ...remuxRows,
      ...VIDEO_FORMATS.map(({ format, title, caption }) => ({
        choice: { kind: "video", format } as const,
        title,
        caption,
        lossless: false,
      })),
    ];
  }
  return [
    ...remuxRows,
    ...AUDIO_FORMATS.map(({ format, title, caption }) => ({
      choice: { kind: "audio", format } as const,
      title,
      caption: info.hasCoverArt
        ? HOLDS_COVER.includes(format)
          ? "Keeps tags and cover art."
          : "Keeps tags."
        : caption,
      lossless: false,
    })),
  ];
}

export function formatTitle(choice: FormatChoice): string {
  if (choice.kind === "remux") return `Remux to ${containerLabel(choice.container)}`;
  const formats: { format: string; title: string }[] =
    choice.kind === "video" ? VIDEO_FORMATS : AUDIO_FORMATS;
  return formats.find((f) => f.format === choice.format)?.title ?? choice.format;
}

// ---------------------------------------------------------------------------------------------
// Codecs

/** The codecs whose encoders come from the operating system and are checked on this computer. */
export type OsCodec = "h264" | "hevc";

export const isOsCodec = (codec: VideoCodec): codec is OsCodec =>
  codec === "h264" || codec === "hevc";

export function videoCodecs(format: VideoFormat): VideoCodec[] {
  switch (format) {
    case "mp4":
      return ["h264", "hevc"];
    case "webm":
      return ["vp9", "av1"];
    case "mkv":
      return ["h264", "hevc", "vp9", "av1"];
  }
}

export function audioCodecs(format: VideoFormat): AudioCodec[] {
  switch (format) {
    case "mp4":
      return ["aac"];
    case "webm":
      return ["opus"];
    case "mkv":
      return ["aac", "opus"];
  }
}

/** The audio codec that goes with `video` when none is chosen, as media-core pairs them. */
export function pairedAudio(format: VideoFormat, video: VideoCodec): AudioCodec {
  if (format === "webm" || (format === "mkv" && (video === "vp9" || video === "av1"))) {
    return "opus";
  }
  return "aac";
}

export const AUDIO_CODEC_LABELS: Partial<Record<AudioCodec, string>> = { aac: "AAC", opus: "Opus" };

export const VIDEO_CODEC_LABELS: Record<VideoCodec, string> = {
  h264: "H.264",
  hevc: "HEVC",
  vp9: "VP9",
  av1: "AV1",
};

/** The state of the encoder check, shared by every codec that needs it. */
export type EncoderCheck =
  | { kind: "unchecked" }
  | { kind: "checking" }
  | { kind: "checked"; support: EncoderSupport }
  | { kind: "failed"; error: AppError };

/** Whether an available operating-system encoder suits this source, from Rust's plan. */
export type Fit = { kind: "fits" } | { kind: "unsuitable"; reason: string };

export type CodecState =
  | { kind: "checking" }
  | { kind: "available"; encoder: string }
  /** Missing or failed its check. */
  | { kind: "unavailable"; reason: string }
  /** Works here, but not for this source (for example a 10-bit file). */
  | { kind: "unsuitable"; reason: string }
  /** The check was inconclusive: offer "Check again". */
  | { kind: "inconclusive"; reason: string };

export function frameworkLabel(framework: Framework): string {
  switch (framework.kind) {
    case "mediaFoundation":
      return "Media Foundation";
    case "videoToolbox":
      return "VideoToolbox";
    case "vaapi":
      return "VAAPI";
  }
}

/** `text` as a sentence ending in a full stop. */
export function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Whether `codec` can be used for this source, and why not. */
export function codecState(
  codec: VideoCodec,
  encoders: EncoderCheck,
  fits: Partial<Record<OsCodec, Fit>>,
): CodecState {
  if (codec === "vp9") return { kind: "available", encoder: "libvpx" };
  if (codec === "av1") return { kind: "available", encoder: "SVT-AV1" };
  switch (encoders.kind) {
    case "unchecked":
    case "checking":
      return { kind: "checking" };
    case "failed":
      return { kind: "unavailable", reason: sentence(encoders.error.message) };
  }
  const availability = encoders.support[codec];
  if (availability.state === "unavailable") {
    return { kind: "unavailable", reason: sentence(availability.reason) };
  }
  if (availability.state === "unknown") {
    return {
      kind: "inconclusive",
      reason: `The check was inconclusive: ${sentence(lowerFirst(availability.reason))}`,
    };
  }
  const fit = fits[codec];
  if (!fit) return { kind: "checking" };
  if (fit.kind === "unsuitable") return { kind: "unsuitable", reason: sentence(fit.reason) };
  return { kind: "available", encoder: frameworkLabel(availability.encoder.framework) };
}

/** Whether any MP4 encoder works for this source: null while that is not known yet. */
export function mp4Works(
  encoders: EncoderCheck,
  fits: Partial<Record<OsCodec, Fit>>,
): boolean | null {
  const states = videoCodecs("mp4").map((c) => codecState(c, encoders, fits));
  if (states.some((s) => s.kind === "available")) return true;
  if (states.some((s) => s.kind === "checking")) return null;
  return false;
}

// ---------------------------------------------------------------------------------------------
// Resolution and quality

export const RESOLUTIONS: { value: Resolution; label: string; height: number | null }[] = [
  { value: "source", label: "Same as source", height: null },
  { value: "p2160", label: "2160p", height: 2160 },
  { value: "p1080", label: "1080p", height: 1080 },
  { value: "p720", label: "720p", height: 720 },
  { value: "p480", label: "480p", height: 480 },
];

/** Video is never upscaled: a resolution above the source's height cannot be chosen. */
export function resolutionAllowed(resolution: Resolution, sourceHeight: number): boolean {
  const height = RESOLUTIONS.find((r) => r.value === resolution)?.height ?? null;
  return height === null || height <= sourceHeight;
}

/** The resolution group's help line. */
export function resolutionHelp(sourceHeight: number): string {
  const above = RESOLUTIONS.filter((r) => r.height !== null && r.height > sourceHeight)
    .map((r) => r.label)
    .reverse();
  if (above.length === 0) return "The aspect ratio is kept.";
  const verb = above.length === 1 ? "is" : "are";
  return `Never upscaled: ${list(above)} ${verb} above the source's ${sourceHeight}p. The aspect ratio is kept.`;
}

/** The output's height in words, for the progress line: "1080p". */
export function outputHeightLabel(resolution: Resolution, sourceHeight: number): string {
  const height = RESOLUTIONS.find((r) => r.value === resolution)?.height ?? sourceHeight;
  return `${height}p`;
}

export const QUALITIES: { value: Quality; label: string; caption: string }[] = [
  { value: "high", label: "High", caption: "Closest to the source; largest file." },
  { value: "balanced", label: "Balanced", caption: "Good quality at a moderate size." },
  { value: "small", label: "Small", caption: "Smallest file; some loss you may notice." },
];

export const qualityLabel = (quality: Quality) =>
  QUALITIES.find((q) => q.value === quality)?.label ?? quality;
