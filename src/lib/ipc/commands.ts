// One typed wrapper per Rust command. The rest of the frontend calls Rust only through here.
import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AppError,
  AudioInfo,
  ConversionPlan,
  ConversionPlanRequest,
  ConversionRequest,
  ConversionResult,
  EncoderSupport,
  EngineKind,
  EngineStatus,
  FrameTable,
  MarkerRequest,
  MediaInfo,
  Peaks,
  PlanRequest,
  PlanView,
  PreviewCopy,
  SilenceOptions,
  SilenceResult,
  SplitProgress,
  SplitRequest,
  SplitResult,
  VideoPlanRequest,
  VideoPlanView,
  VideoSplitRequest,
} from "./types";

export type JobKind = "peaks" | "silence" | "split" | "frames" | "still" | "preview" | "convert";

/** A new id for a cancellable job; the frontend owns ids so it can cancel before the job starts. */
export function newJobId(kind: JobKind): string {
  return `${kind}-${crypto.randomUUID()}`;
}

export function isAppError(value: unknown): value is AppError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AppError).code === "string" &&
    typeof (value as AppError).message === "string"
  );
}

/** Any rejection from a command as an AppError, so callers handle one shape. */
export function toAppError(value: unknown): AppError {
  if (isAppError(value)) return value;
  return { code: "internal", message: String(value), detail: null };
}

export const engineStatus = (kind: EngineKind) => invoke<EngineStatus>("engine_status", { kind });

export const cancelJob = (jobId: string) => invoke<void>("cancel_job", { jobId });

export const probeAudio = (path: string) => invoke<AudioInfo>("probe_audio", { path });

/** Details of any media file, for the video tools; also allows the webview to play it. */
export const probeMedia = (path: string) => invoke<MediaInfo>("probe_media", { path });

/** Asks the user for the folder to write outputs to. Resolves to its path, or null if cancelled.
 *  Unlike the dialog plugin's folder picker, choosing a folder does not let the webview read it. */
export const pickOutputFolder = (defaultPath?: string) =>
  invoke<string | null>("pick_output_folder", { defaultPath: defaultPath ?? null });

/** Peaks of an MP3, or with `audioStream` (a position in `MediaInfo.audio`) of a probed file's
 *  audio stream. */
export const computePeaks = (
  jobId: string,
  path: string,
  peakCount: number,
  audioStream?: number,
) => invoke<Peaks>("compute_peaks", { jobId, path, peakCount, audioStream });

/** Silence in an MP3, or with `audioStream` in a probed file's audio stream. */
export const detectSilence = (
  jobId: string,
  path: string,
  options: SilenceOptions,
  audioStream?: number,
) => invoke<SilenceResult>("detect_silence", { jobId, path, options, audioStream });

export const generateMarkers = (durationSecs: number, request: MarkerRequest) =>
  invoke<number[]>("generate_markers", { durationSecs, request });

export const buildSplitPlan = (request: PlanRequest) =>
  invoke<PlanView>("build_split_plan", { request });

export function executeSplit(
  jobId: string,
  request: SplitRequest,
  onProgress: (progress: SplitProgress) => void,
): Promise<SplitResult> {
  const channel = new Channel<SplitProgress>();
  channel.onmessage = onProgress;
  return invoke<SplitResult>("execute_split", { jobId, request, onProgress: channel });
}

// ---------------------------------------------------------------------------------------------
// Binary responses

/** The bytes of a command that returns raw data: an ArrayBuffer from Tauri's IPC, or an array of
 *  numbers where the IPC falls back to JSON. */
function bytesOf(value: unknown): ArrayBuffer {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice().buffer;
  }
  if (Array.isArray(value)) return Uint8Array.from(value as number[]).buffer;
  throw malformed("the engine returned no data");
}

function malformed(detail: string): AppError {
  return { code: "internal", message: "The media engine's answer could not be read.", detail };
}

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** Decodes the frame table's bytes (layout in `src-tauri/src/commands/video_splitter.rs`):
 *  little-endian u32 frame count n, u32 keyframe count k, n f64 times, k u32 keyframe indices. */
export function decodeFrameTable(bytes: ArrayBuffer): FrameTable {
  if (bytes.byteLength < 8) throw malformed("frame table header missing");
  const view = new DataView(bytes);
  const n = view.getUint32(0, true);
  const k = view.getUint32(4, true);
  const keyAt = 8 + 8 * n;
  if (bytes.byteLength !== keyAt + 4 * k) throw malformed("frame table length mismatch");
  if (littleEndian) {
    return {
      times: new Float64Array(bytes.slice(8, keyAt)),
      keyframes: new Uint32Array(bytes.slice(keyAt)),
    };
  }
  const times = new Float64Array(n);
  for (let i = 0; i < n; i++) times[i] = view.getFloat64(8 + 8 * i, true);
  const keyframes = new Uint32Array(k);
  for (let i = 0; i < k; i++) keyframes[i] = view.getUint32(keyAt + 4 * i, true);
  return { times, keyframes };
}

// ---------------------------------------------------------------------------------------------
// Video splitter

/** Reads a video's frame table (a job). Rust keeps it for plans and cuts; this is the only copy
 *  the webview gets. `onProgress` receives the time reached, in seconds. */
export async function frameTable(
  jobId: string,
  path: string,
  onProgress: (secs: number) => void,
): Promise<FrameTable> {
  const channel = new Channel<number>();
  channel.onmessage = onProgress;
  const bytes = await invoke<unknown>("frame_table", { jobId, path, onProgress: channel });
  return decodeFrameTable(bytesOf(bytes));
}

/** A JPEG of the frame at `timeSecs` (seek coordinates), `width` pixels wide: the keyframe at or
 *  before it, or with `exact` the frame itself. A job, so a stale request can be cancelled. */
export async function frameJpeg(
  jobId: string,
  path: string,
  timeSecs: number,
  width: number,
  exact: boolean,
): Promise<Blob> {
  const bytes = await invoke<unknown>("frame_jpeg", { jobId, path, timeSecs, width, exact });
  return new Blob([bytesOf(bytes)], { type: "image/jpeg" });
}

export const buildVideoSplitPlan = (request: VideoPlanRequest) =>
  invoke<VideoPlanView>("build_video_split_plan", { request });

export function executeVideoSplit(
  jobId: string,
  request: VideoSplitRequest,
  onProgress: (progress: SplitProgress) => void,
): Promise<SplitResult> {
  const channel = new Channel<SplitProgress>();
  channel.onmessage = onProgress;
  return invoke<SplitResult>("execute_video_split", { jobId, request, onProgress: channel });
}

/** Writes a 360p preview copy (a job); `onProgress` receives the fraction done. */
export function createPreviewCopy(
  jobId: string,
  path: string,
  onProgress: (fraction: number) => void,
): Promise<PreviewCopy> {
  const channel = new Channel<number>();
  channel.onmessage = onProgress;
  return invoke<PreviewCopy>("create_preview_copy", { jobId, path, onProgress: channel });
}

export const discardPreviewCopy = (id: string) => invoke<void>("discard_preview_copy", { id });

// ---------------------------------------------------------------------------------------------
// Media converter

/** Which H.264 and HEVC encoders work here; `recheck` probes again ("Check again"). */
export const encoderSupport = (recheck = false) =>
  invoke<EncoderSupport>("encoder_support", { recheck });

export const planConversion = (request: ConversionPlanRequest) =>
  invoke<ConversionPlan>("plan_conversion", { request });

/** Converts (a job); `onProgress` receives the fraction done. */
export function executeConversion(
  jobId: string,
  request: ConversionRequest,
  onProgress: (fraction: number) => void,
): Promise<ConversionResult> {
  const channel = new Channel<number>();
  channel.onmessage = onProgress;
  return invoke<ConversionResult>("execute_conversion", { jobId, request, onProgress: channel });
}
