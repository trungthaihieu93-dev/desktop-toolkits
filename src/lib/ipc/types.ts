// TypeScript mirrors of the Rust types the commands exchange (src-tauri/src and
// crates/media-core). Field names are camelCase on both sides. Keep in step with Rust; the
// end-to-end tests exercise every command through this boundary.

export type ErrorCode =
  | "fileNotFound"
  | "notMp3"
  | "notMedia"
  | "engineUnavailable"
  | "engineDependencyMissing"
  | "engineFailed"
  | "encoderUnavailable"
  | "frameTableNotReady"
  | "folderNotWritable"
  | "wouldOverwriteSource"
  | "nameConflict"
  | "diskFull"
  | "invalidTemplate"
  | "invalidMarkers"
  | "invalidSettings"
  | "invalidArgument"
  | "timedOut"
  | "cancelled"
  | "internal";

export interface AppError {
  code: ErrorCode;
  message: string;
  detail: string | null;
}

/** The bundled media engines: the audio engine for the MP3 splitter, the video engine for the
 *  video tools. Each is checked on its own. */
export type EngineKind = "audio" | "video";

export interface EngineStatus {
  available: boolean;
  version: string | null;
  detail: string | null;
  /** The system library the engine cannot find, such as "libva.so.2". */
  missingLibrary: string | null;
}

export interface Tags {
  title: string | null;
  artist: string | null;
  album: string | null;
}

export type MpegVersion = "1" | "2" | "2.5";

export interface AudioInfo {
  path: string;
  durationSecs: number;
  frameCount: number;
  sampleRate: number;
  samplesPerFrame: number;
  mpegVersion: MpegVersion;
  channelLayout: string;
  bitrateKbps: number | null;
  tags: Tags;
  hasCoverArt: boolean;
}

export interface Peaks {
  peaks: number[];
  secondsPerPeak: number;
  /** Where the audio starts on the media timeline; 0 for an MP3. */
  startSecs: number;
}

export interface SilenceOptions {
  thresholdDb: number;
  minDurationSecs: number;
}

export interface SilenceSpan {
  startSecs: number;
  endSecs: number;
}

export interface SilenceResult {
  spans: SilenceSpan[];
  markers: number[];
}

export type MarkerRequest =
  { kind: "interval"; intervalSecs: number } | { kind: "equalParts"; parts: number };

export interface PlanRequest {
  path: string;
  markers: number[];
  template: string;
  outputDir: string;
}

export interface SegmentView {
  index: number;
  startSecs: number;
  endSecs: number;
  fileName: string;
}

export interface PlanView {
  segments: SegmentView[];
  conflicts: string[];
}

export interface SplitRequest extends PlanRequest {
  /** File names the user agreed to replace. */
  confirmedOverwrites: string[];
}

export type SplitStage = "cutting" | "finishing";

export interface SplitProgress {
  stage: SplitStage;
  segmentIndex: number;
  segmentCount: number;
  fileName: string;
  segmentFraction: number;
  overallFraction: number;
}

export type SplitResultStatus = "completed" | "cancelled" | "failed" | "conflicts";

export interface SplitResult {
  status: SplitResultStatus;
  written: string[];
  conflicts: string[];
  error: AppError | null;
}

// ---------------------------------------------------------------------------------------------
// Any media file (video splitter and media converter)

export type Container =
  | "mp4"
  | "mov"
  | "m4a"
  | "mkv"
  | "webm"
  | "avi"
  | "ts"
  | "mp3"
  | "wav"
  | "flac"
  | "ogg"
  | "opus"
  | "aac";

export interface VideoStream {
  /** Index of the stream in the file. */
  index: number;
  codec: string;
  profile: string | null;
  width: number;
  height: number;
  pixelFormat: string | null;
  bitDepth: number;
  frameRate: number | null;
}

export interface AudioStream {
  index: number;
  codec: string;
  sampleRate: number | null;
  channelLayout: string | null;
}

export interface MediaInfo {
  path: string;
  container: Container;
  demuxer: string;
  durationSecs: number | null;
  bitrateKbps: number | null;
  /** The first video stream that is not cover art. */
  video: VideoStream | null;
  audio: AudioStream[];
  otherStreamCount: number;
  tags: Tags;
  hasCoverArt: boolean;
  coverArtStream: number | null;
}

/** Every frame's time in seconds, in FFmpeg's seek coordinates, and the keyframes' indices. */
export interface FrameTable {
  times: Float64Array;
  keyframes: Uint32Array;
}

// ---------------------------------------------------------------------------------------------
// Encoders

export type VideoCodec = "h264" | "hevc" | "vp9" | "av1";

export type AudioCodec = "aac" | "opus" | "mp3" | "flac" | "pcm16" | "pcm24";

export type Quality = "high" | "balanced" | "small";

export type Framework =
  | { kind: "mediaFoundation"; hardware: boolean }
  | { kind: "videoToolbox"; software: boolean }
  | { kind: "vaapi"; device: string };

export interface OsEncoder {
  codec: VideoCodec;
  /** FFmpeg's encoder name, such as "h264_mf". */
  ffmpegName: string;
  framework: Framework;
}

export type Availability =
  | { state: "available"; encoder: OsEncoder }
  | { state: "unavailable"; reason: string }
  /** Inconclusive, for example a busy encoder: offer "Check again". */
  | { state: "unknown"; reason: string };

export interface EncoderSupport {
  h264: Availability;
  hevc: Availability;
}

export type VideoEncoder = { kind: "os"; encoder: OsEncoder } | { kind: "vp9" } | { kind: "av1" };

// ---------------------------------------------------------------------------------------------
// Video splitter

export type CutMode = "lossless" | "precise";

/** What a precise cut writes when no encoder of the source's codec suits it. */
export type PreciseFallback = "ask" | "webm";

export interface VideoPlanRequest {
  path: string;
  /** Markers as frame indices into the frame table. */
  markers: number[];
  mode: CutMode;
  fallback: PreciseFallback;
  template: string;
  outputDir: string;
}

export interface VideoSplitRequest extends VideoPlanRequest {
  /** File names the user agreed to replace. */
  confirmedOverwrites: string[];
}

export interface Reencode {
  video: VideoEncoder;
  audio: AudioCodec;
}

export interface VideoSegmentView {
  index: number;
  startFrame: number;
  endFrame: number;
  startSecs: number;
  endSecs: number;
  /** How much earlier than its marker the part starts; zero when precise. */
  shiftSecs: number;
  keyframeGapSecs: number;
  fileName: string;
}

export interface VideoPlanView {
  mode: CutMode;
  outputContainer: Container;
  reencode: Reencode | null;
  /** Why a precise cut cannot run yet: the user must choose WebM or a lossless cut. */
  needsChoice: string | null;
  segments: VideoSegmentView[];
  conflicts: string[];
}

export interface PreviewCopy {
  /** Opaque: the only way to discard the copy. */
  id: string;
  /** Where to play the copy from. */
  path: string;
}

// ---------------------------------------------------------------------------------------------
// Media converter

export type VideoFormat = "mp4" | "webm" | "mkv";

export type AudioFormat = "mp3" | "m4a" | "wav" | "flac" | "opus";

export type Resolution = "source" | "p2160" | "p1080" | "p720" | "p480";

export type Target =
  | { kind: "remux"; container: Container }
  | {
      kind: "video";
      format: VideoFormat;
      codec: VideoCodec;
      resolution: Resolution;
      quality: Quality;
      /** One of the format's audio codecs (AAC or Opus in MKV); null for the one that goes
       *  with `codec`. */
      audio: AudioCodec | null;
    }
  | { kind: "audio"; format: AudioFormat; quality: Quality };

export interface ConversionPlanRequest {
  path: string;
  target: Target;
  outputDir: string;
  /** The output name without its extension; empty for the default. */
  fileStem: string;
}

export interface ConversionRequest extends ConversionPlanRequest {
  /** The existing file name the user agreed to replace, if any. */
  confirmedOverwrite: string | null;
}

export interface ConversionPlan {
  input: string;
  demuxer: string;
  target: Target;
  container: Container;
  output: string;
  fileName: string;
  /** A file with the output's name already exists. */
  conflict: boolean;
  videoEncoder: VideoEncoder | null;
  audioCodec: AudioCodec | null;
  /** Why the conversion cannot run on this computer. */
  unavailable: string | null;
  /** Streams the output leaves out, in words. */
  leftOut: string[];
  durationSecs: number | null;
}

export type ConversionStatus = "completed" | "cancelled" | "failed" | "conflict";

export interface ConversionResult {
  status: ConversionStatus;
  output: string | null;
  sizeBytes: number | null;
  /** The written file's duration, read back from it. */
  durationSecs: number | null;
  /** The output's file name when it already exists and was not confirmed. */
  conflict: string | null;
  error: AppError | null;
}
