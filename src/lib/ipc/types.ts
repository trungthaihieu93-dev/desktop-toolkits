// TypeScript mirrors of the Rust types the commands exchange (src-tauri/src and
// crates/media-core). Field names are camelCase on both sides. Keep in step with Rust; the
// end-to-end tests exercise every command through this boundary.

export type ErrorCode =
  | "fileNotFound"
  | "notMp3"
  | "notMedia"
  | "engineUnavailable"
  | "engineFailed"
  | "folderNotWritable"
  | "wouldOverwriteSource"
  | "nameConflict"
  | "diskFull"
  | "invalidTemplate"
  | "invalidMarkers"
  | "invalidSettings"
  | "invalidArgument"
  | "cancelled"
  | "internal";

export interface AppError {
  code: ErrorCode;
  message: string;
  detail: string | null;
}

export interface EngineStatus {
  available: boolean;
  version: string | null;
  detail: string | null;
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
