// The MP3 splitter's state as one pure reducer, so its behaviour is testable without rendering.
// Markers are stored as MP3 frame indices: every marker sits on a frame boundary by construction.
import type {
  AppError,
  AudioInfo,
  Peaks,
  PlanView,
  SilenceOptions,
  SplitProgress,
  SplitResult,
} from "@/lib/ipc";
import { dirName } from "@/lib/format";

export interface Marker {
  id: string;
  frame: number;
  /** Suggested by silence detection and not yet accepted. */
  suggested: boolean;
}

export type Mode = "manual" | "silence" | "interval";

export interface IntervalSettings {
  kind: "every" | "parts";
  minutes: number;
  seconds: number;
  parts: number;
}

export type RunState =
  | { kind: "idle" }
  | { kind: "conflicts"; names: string[] }
  | { kind: "running"; jobId: string; progress: SplitProgress | null; cancelling: boolean }
  | { kind: "finished"; result: SplitResult };

export type Confirm =
  | { kind: "replace-markers"; source: "silence" | "interval"; count: number }
  | { kind: "replace-file"; path: string };

export interface SplitterState {
  /** Increases with every file opened; results for an earlier session are ignored. */
  session: number;
  info: AudioInfo | null;
  loadingPath: string | null;
  fileError: AppError | null;
  notice: string | null;
  peaks: Peaks | null;
  peaksError: AppError | null;
  markers: Marker[];
  /** Increases on every marker change or refused move, so the waveform can resync. */
  markersRevision: number;
  nextMarkerId: number;
  selectedMarkerId: string | null;
  selectedSegment: number | null;
  mode: Mode;
  silence: SilenceOptions;
  silenceJobId: string | null;
  silenceError: AppError | null;
  interval: IntervalSettings;
  intervalError: AppError | null;
  folder: string | null;
  folderChosen: boolean;
  template: string;
  /** Number of the latest plan request; older answers are ignored. */
  planRequest: number;
  plan: PlanView | null;
  planError: AppError | null;
  run: RunState;
  confirm: Confirm | null;
}

export const DEFAULT_TEMPLATE = "{name} - {index:02}";

export const initialState: SplitterState = {
  session: 0,
  info: null,
  loadingPath: null,
  fileError: null,
  notice: null,
  peaks: null,
  peaksError: null,
  markers: [],
  markersRevision: 0,
  nextMarkerId: 1,
  selectedMarkerId: null,
  selectedSegment: null,
  mode: "manual",
  silence: { thresholdDb: -50, minDurationSecs: 1.5 },
  silenceJobId: null,
  silenceError: null,
  interval: { kind: "every", minutes: 10, seconds: 0, parts: 3 },
  intervalError: null,
  folder: null,
  folderChosen: false,
  template: DEFAULT_TEMPLATE,
  planRequest: 0,
  plan: null,
  planError: null,
  run: { kind: "idle" },
  confirm: null,
};

export type Action =
  | { type: "fileLoading"; session: number; path: string }
  | { type: "fileLoaded"; session: number; info: AudioInfo }
  | { type: "fileFailed"; session: number; error: AppError }
  | { type: "peaksLoaded"; session: number; peaks: Peaks }
  | { type: "peaksFailed"; session: number; error: AppError }
  | { type: "notice"; text: string | null }
  | { type: "markerAdded"; frame: number }
  | { type: "markerMoved"; id: string; frame: number }
  | { type: "markerNudged"; id: string; delta: number }
  | { type: "markerDeleted"; id: string }
  | { type: "markerSelected"; id: string | null }
  | { type: "segmentSelected"; index: number | null }
  | { type: "markersReplaced"; frames: number[]; suggested: boolean }
  | { type: "suggestionsAccepted" }
  | { type: "suggestionsDiscarded" }
  | { type: "modeChanged"; mode: Mode }
  | { type: "silenceChanged"; options: Partial<SilenceOptions> }
  | { type: "silenceStarted"; jobId: string }
  | { type: "silenceFinished"; jobId: string; error: AppError | null }
  | { type: "intervalChanged"; settings: Partial<IntervalSettings> }
  | { type: "intervalFailed"; error: AppError | null }
  | { type: "folderChosen"; path: string }
  | { type: "templateChanged"; template: string }
  | { type: "planRequested"; request: number }
  | { type: "planLoaded"; request: number; plan: PlanView }
  | { type: "planFailed"; request: number; error: AppError }
  | { type: "planCleared" }
  | { type: "runConflicts"; names: string[] }
  | { type: "runStarted"; jobId: string }
  | { type: "runProgress"; jobId: string; progress: SplitProgress }
  | { type: "runCancelling" }
  | { type: "runFinished"; jobId: string; result: SplitResult }
  | { type: "runDismissed" }
  | { type: "confirmRequested"; confirm: Confirm }
  | { type: "confirmDismissed" };

export function frameDuration(info: AudioInfo): number {
  return info.samplesPerFrame / info.sampleRate;
}

/** The nearest frame boundary to `secs`. */
export function frameAt(info: AudioInfo, secs: number): number {
  return Math.round(Math.max(0, secs) / frameDuration(info));
}

export function secsAt(info: AudioInfo, frame: number): number {
  return frame * frameDuration(info);
}

/** Markers must lie strictly inside the file, so every segment holds audio. */
export function isValidFrame(info: AudioInfo, frame: number): boolean {
  return Number.isInteger(frame) && frame >= 1 && frame <= info.frameCount - 1;
}

function clampFrame(info: AudioInfo, frame: number): number {
  return Math.min(info.frameCount - 1, Math.max(1, Math.round(frame)));
}

const sortMarkers = (markers: Marker[]) => [...markers].sort((a, b) => a.frame - b.frame);

function withMarkers(state: SplitterState, markers: Marker[], extra: Partial<SplitterState> = {}) {
  return {
    ...state,
    markers: sortMarkers(markers),
    markersRevision: state.markersRevision + 1,
    selectedSegment: null,
    ...extra,
  };
}

/** Markers the split would use, in seconds. */
export function markerSecs(state: SplitterState): number[] {
  return state.info ? state.markers.map((m) => secsAt(state.info as AudioInfo, m.frame)) : [];
}

export const hasSuggestions = (state: SplitterState) => state.markers.some((m) => m.suggested);

/** Why the split cannot start, or null when it can. */
export function splitBlocker(state: SplitterState): string | null {
  if (!state.info) return "Open an MP3 file first.";
  if (state.markers.length === 0) return "Add at least one marker.";
  if (hasSuggestions(state)) return "Accept or discard the suggested markers first.";
  if (state.planError) return "Fix the problem shown above first.";
  if (!state.plan) return "Preparing the file names…";
  if (state.run.kind !== "idle") return "A split is already in progress.";
  return null;
}

export function reducer(state: SplitterState, action: Action): SplitterState {
  switch (action.type) {
    case "fileLoading":
      return {
        ...state,
        session: action.session,
        loadingPath: action.path,
        fileError: null,
        notice: null,
      };

    case "fileLoaded": {
      if (action.session !== state.session) return state;
      return {
        ...initialState,
        session: state.session,
        nextMarkerId: state.nextMarkerId,
        markersRevision: state.markersRevision + 1,
        mode: state.mode,
        silence: state.silence,
        interval: state.interval,
        template: state.template,
        info: action.info,
        folder: state.folderChosen ? state.folder : dirName(action.info.path),
        folderChosen: state.folderChosen,
      };
    }

    case "fileFailed":
      // The previously open file, if any, stays open.
      if (action.session !== state.session) return state;
      return { ...state, loadingPath: null, fileError: action.error };

    case "peaksLoaded":
      if (action.session !== state.session) return state;
      return { ...state, peaks: action.peaks, peaksError: null };

    case "peaksFailed":
      if (action.session !== state.session) return state;
      return { ...state, peaksError: action.error };

    case "notice":
      return { ...state, notice: action.text };

    case "markerAdded": {
      const info = state.info;
      if (!info) return state;
      if (!isValidFrame(info, action.frame)) {
        return { ...state, notice: "A marker cannot sit at the very start or end of the file." };
      }
      if (state.markers.some((m) => m.frame === action.frame)) {
        return { ...state, notice: "There is already a marker on this frame." };
      }
      const id = `m${state.nextMarkerId}`;
      return withMarkers(state, [...state.markers, { id, frame: action.frame, suggested: false }], {
        nextMarkerId: state.nextMarkerId + 1,
        selectedMarkerId: id,
        notice: null,
      });
    }

    case "markerMoved":
    case "markerNudged": {
      const info = state.info;
      const marker = state.markers.find((m) => m.id === action.id);
      if (!info || !marker) return state;
      const target = clampFrame(
        info,
        action.type === "markerMoved" ? action.frame : marker.frame + action.delta,
      );
      if (target === marker.frame) return { ...state, markersRevision: state.markersRevision + 1 };
      if (state.markers.some((m) => m.id !== marker.id && m.frame === target)) {
        // Refused: the marker returns to where it was.
        return { ...state, markersRevision: state.markersRevision + 1 };
      }
      return withMarkers(
        state,
        state.markers.map((m) => (m.id === marker.id ? { ...m, frame: target } : m)),
        { selectedMarkerId: marker.id },
      );
    }

    case "markerDeleted":
      if (!state.markers.some((m) => m.id === action.id)) return state;
      return withMarkers(
        state,
        state.markers.filter((m) => m.id !== action.id),
        { selectedMarkerId: state.selectedMarkerId === action.id ? null : state.selectedMarkerId },
      );

    case "markerSelected":
      return { ...state, selectedMarkerId: action.id };

    case "segmentSelected":
      return { ...state, selectedSegment: action.index };

    case "markersReplaced": {
      const info = state.info;
      if (!info) return state;
      const frames = [...new Set(action.frames)].filter((f) => isValidFrame(info, f));
      let nextId = state.nextMarkerId;
      const markers = frames.map((frame) => ({
        id: `m${nextId++}`,
        frame,
        suggested: action.suggested,
      }));
      return withMarkers(state, markers, {
        nextMarkerId: nextId,
        selectedMarkerId: null,
        confirm: null,
      });
    }

    case "suggestionsAccepted":
      return withMarkers(
        state,
        state.markers.map((m) => ({ ...m, suggested: false })),
      );

    case "suggestionsDiscarded":
      return withMarkers(
        state,
        state.markers.filter((m) => !m.suggested),
        { selectedMarkerId: null },
      );

    case "modeChanged":
      return { ...state, mode: action.mode };

    case "silenceChanged":
      return { ...state, silence: { ...state.silence, ...action.options }, silenceError: null };

    case "silenceStarted":
      return { ...state, silenceJobId: action.jobId, silenceError: null, confirm: null };

    case "silenceFinished":
      if (action.jobId !== state.silenceJobId) return state;
      return { ...state, silenceJobId: null, silenceError: action.error };

    case "intervalChanged":
      return { ...state, interval: { ...state.interval, ...action.settings }, intervalError: null };

    case "intervalFailed":
      return { ...state, intervalError: action.error, confirm: null };

    case "folderChosen":
      return { ...state, folder: action.path, folderChosen: true };

    case "templateChanged":
      return { ...state, template: action.template };

    case "planRequested":
      return { ...state, planRequest: action.request };

    case "planLoaded":
      if (action.request !== state.planRequest) return state;
      return { ...state, plan: action.plan, planError: null };

    case "planFailed":
      if (action.request !== state.planRequest) return state;
      return { ...state, plan: null, planError: action.error };

    case "planCleared":
      return { ...state, plan: null, planError: null };

    case "runConflicts":
      return { ...state, run: { kind: "conflicts", names: action.names } };

    case "runStarted":
      return {
        ...state,
        run: { kind: "running", jobId: action.jobId, progress: null, cancelling: false },
      };

    case "runProgress":
      if (state.run.kind !== "running" || state.run.jobId !== action.jobId) return state;
      return { ...state, run: { ...state.run, progress: action.progress } };

    case "runCancelling":
      if (state.run.kind !== "running") return state;
      return { ...state, run: { ...state.run, cancelling: true } };

    case "runFinished":
      if (state.run.kind !== "running" || state.run.jobId !== action.jobId) return state;
      return { ...state, run: { kind: "finished", result: action.result } };

    case "runDismissed":
      return { ...state, run: { kind: "idle" } };

    case "confirmRequested":
      return { ...state, confirm: action.confirm };

    case "confirmDismissed":
      return { ...state, confirm: null };
  }
}
