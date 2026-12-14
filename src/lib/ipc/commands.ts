// One typed wrapper per Rust command. The rest of the frontend calls Rust only through here.
import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AppError,
  AudioInfo,
  EngineStatus,
  MarkerRequest,
  Peaks,
  PlanRequest,
  PlanView,
  SilenceOptions,
  SilenceResult,
  SplitProgress,
  SplitRequest,
  SplitResult,
} from "./types";

export type JobKind = "peaks" | "silence" | "split";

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

export const engineStatus = () => invoke<EngineStatus>("engine_status");

export const cancelJob = (jobId: string) => invoke<void>("cancel_job", { jobId });

export const probeAudio = (path: string) => invoke<AudioInfo>("probe_audio", { path });

export const computePeaks = (jobId: string, path: string, peakCount: number) =>
  invoke<Peaks>("compute_peaks", { jobId, path, peakCount });

export const detectSilence = (jobId: string, path: string, options: SilenceOptions) =>
  invoke<SilenceResult>("detect_silence", { jobId, path, options });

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
