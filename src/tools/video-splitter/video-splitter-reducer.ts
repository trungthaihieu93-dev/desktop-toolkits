// The video splitter's state as one pure reducer, so its behaviour is testable without rendering.
// Markers are frame indices into the frame table Rust read; plans and cuts receive those indices,
// never times. Every asynchronous result carries the session, job or request it answers, and a
// result for an earlier one is ignored.
import type {
  AppError,
  CutMode,
  EncoderSupport,
  FrameTable,
  MediaInfo,
  Peaks,
  PreciseFallback,
  PreviewCopy,
  SilenceOptions,
  SplitProgress,
  SplitResult,
  VideoPlanView,
} from "@/lib/ipc";
import { dirName } from "@/lib/format";
import type { Confirm, IntervalSettings, Mode } from "../shared/split-types";
import { frameCount } from "./media-time";

export interface Marker {
  id: string;
  frame: number;
  /** Suggested by silence detection and not yet accepted. */
  suggested: boolean;
}

/** Why the last file could not be opened. The file open before it, if any, stays open. */
export type FileProblem =
  { kind: "error"; error: AppError; path: string } | { kind: "noVideo"; path: string };

export interface Notice {
  title: string;
  description: string | null;
}

/** What the preview shows. `request` numbers each playability check; answers to an earlier
 *  check are ignored. */
export type Preview =
  | { kind: "checking"; request: number }
  /** The video plays; its first frame's time on the element's own timeline is being read. */
  | { kind: "measuring"; request: number }
  /** `firstFrame` is that time, or null when it could not be read. */
  | { kind: "playable"; request: number; firstFrame: number | null }
  /** Still frames instead of video; `audio` when the audio alone plays. */
  | { kind: "fallback"; request: number; audio: boolean };

export type CopyState =
  | { kind: "none" }
  | { kind: "creating"; jobId: string; fraction: number }
  | { kind: "ready"; id: string; path: string }
  | { kind: "failed"; error: AppError };

export type EncoderCheck =
  | { kind: "unchecked" }
  | { kind: "checking" }
  | { kind: "checked"; support: EncoderSupport }
  | { kind: "failed"; error: AppError };

export type RunState =
  | { kind: "idle" }
  | { kind: "conflicts"; names: string[] }
  | { kind: "running"; jobId: string; progress: SplitProgress | null; cancelling: boolean }
  | { kind: "finished"; result: SplitResult };

export interface VideoSplitterState {
  /** The open file's session: increases with every file opened, and results for an earlier
   *  session are ignored. */
  session: number;
  /** The session of the file being opened. The open file keeps its session, and its results,
   *  until this one has loaded; if it fails, the open file carries on. */
  loadingSession: number;
  info: MediaInfo | null;
  loadingPath: string | null;
  fileProblem: FileProblem | null;
  notice: Notice | null;
  table: FrameTable | null;
  tableJobId: string | null;
  /** How far the frame table has been read, in seconds. */
  tableProgress: number;
  tableError: AppError | null;
  peaks: Peaks | null;
  peaksError: AppError | null;
  preview: Preview;
  copy: CopyState;
  markers: Marker[];
  /** Increases on every marker change or refused move, so the timeline can resync. */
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
  cutMode: CutMode;
  /** What a precise cut writes when no encoder of the source's codec suits it. */
  fallback: PreciseFallback;
  encoders: EncoderCheck;
  folder: string | null;
  folderChosen: boolean;
  template: string;
  /** Number of the latest plan request; older answers are ignored. */
  planRequest: number;
  plan: VideoPlanView | null;
  planError: AppError | null;
  run: RunState;
  confirm: Confirm | null;
}

export const DEFAULT_TEMPLATE = "{name} - {index:02}";

export const initialState: VideoSplitterState = {
  session: 0,
  loadingSession: 0,
  info: null,
  loadingPath: null,
  fileProblem: null,
  notice: null,
  table: null,
  tableJobId: null,
  tableProgress: 0,
  tableError: null,
  peaks: null,
  peaksError: null,
  preview: { kind: "checking", request: 0 },
  copy: { kind: "none" },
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
  cutMode: "lossless",
  fallback: "ask",
  encoders: { kind: "unchecked" },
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
  | { type: "fileLoaded"; session: number; info: MediaInfo }
  | { type: "fileFailed"; session: number; problem: FileProblem }
  | { type: "fileClosed" }
  | { type: "tableStarted"; session: number; jobId: string }
  | { type: "tableProgress"; jobId: string; secs: number }
  | { type: "tableLoaded"; session: number; table: FrameTable }
  | { type: "tableFailed"; session: number; error: AppError }
  | { type: "peaksLoaded"; session: number; peaks: Peaks }
  | { type: "peaksFailed"; session: number; error: AppError }
  | { type: "notice"; notice: Notice | null }
  | { type: "previewChecking"; session: number; request: number }
  | { type: "previewDecided"; session: number; request: number; playable: boolean; audio: boolean }
  | { type: "originMeasured"; session: number; request: number; firstFrame: number | null }
  | { type: "audioFailed"; session: number; request: number }
  | { type: "copyStarted"; jobId: string }
  | { type: "copyProgress"; jobId: string; fraction: number }
  /** `copy` null and `error` null: cancelled. */
  | { type: "copyFinished"; jobId: string; copy: PreviewCopy | null; error: AppError | null }
  | { type: "markerAdded"; frame: number }
  | { type: "markerMoved"; id: string; frame: number }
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
  | { type: "cutModeChanged"; mode: CutMode }
  | { type: "fallbackChosen"; fallback: PreciseFallback }
  | { type: "encodersChecking" }
  | { type: "encodersChecked"; support: EncoderSupport }
  | { type: "encodersFailed"; error: AppError }
  | { type: "folderChosen"; path: string }
  | { type: "templateChanged"; template: string }
  | { type: "planRequested"; request: number }
  | { type: "planLoaded"; request: number; plan: VideoPlanView }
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

/** Markers must lie strictly inside the video, so every part holds frames. */
export function isValidFrame(table: FrameTable, frame: number): boolean {
  return Number.isInteger(frame) && frame >= 1 && frame <= frameCount(table) - 1;
}

const sortMarkers = (markers: Marker[]) => [...markers].sort((a, b) => a.frame - b.frame);

function withMarkers(
  state: VideoSplitterState,
  markers: Marker[],
  extra: Partial<VideoSplitterState> = {},
): VideoSplitterState {
  return {
    ...state,
    markers: sortMarkers(markers),
    markersRevision: state.markersRevision + 1,
    selectedSegment: null,
    ...extra,
  };
}

export const hasSuggestions = (state: VideoSplitterState) => state.markers.some((m) => m.suggested);

/** Whether the split waits for the encoder check: only a precise cut of an H.264 or HEVC video
 *  depends on this computer's encoders. */
export function needsEncoderCheck(state: VideoSplitterState): boolean {
  const codec = state.info?.video?.codec;
  return state.cutMode === "precise" && (codec === "h264" || codec === "hevc");
}

/** Why the split cannot start, or null when it can. */
export function splitBlocker(state: VideoSplitterState): string | null {
  if (!state.info) return "Open a video file first.";
  if (!state.table) return "Waiting for the timeline.";
  if (state.markers.length === 0) return "Add at least one marker.";
  if (hasSuggestions(state)) return "Accept or discard the suggested markers first.";
  if (needsEncoderCheck(state) && state.encoders.kind === "checking") {
    return "Waiting for the encoder check.";
  }
  if (state.plan?.needsChoice) return "Choose WebM or a lossless cut first.";
  if (state.planError) return "Fix the problem shown above first.";
  if (!state.plan) return "Preparing the file names…";
  if (state.run.kind !== "idle") return "A split is already in progress.";
  return null;
}

function forPreview(state: VideoSplitterState, session: number, request: number): boolean {
  return session === state.session && request === state.preview.request;
}

export function reducer(state: VideoSplitterState, action: Action): VideoSplitterState {
  switch (action.type) {
    case "fileLoading":
      return {
        ...state,
        loadingSession: action.session,
        loadingPath: action.path,
        fileProblem: null,
        notice: null,
      };

    case "fileLoaded":
      if (action.session !== state.loadingSession) return state;
      return {
        ...initialState,
        session: action.session,
        loadingSession: action.session,
        nextMarkerId: state.nextMarkerId,
        markersRevision: state.markersRevision + 1,
        mode: state.mode,
        silence: state.silence,
        interval: state.interval,
        template: state.template,
        encoders: state.encoders,
        info: action.info,
        folder: state.folderChosen ? state.folder : dirName(action.info.path),
        folderChosen: state.folderChosen,
      };

    case "fileFailed":
      // The previously open file, if any, stays open, and its results still arrive.
      if (action.session !== state.loadingSession) return state;
      return { ...state, loadingPath: null, fileProblem: action.problem };

    case "fileClosed":
      return {
        ...initialState,
        session: state.session,
        nextMarkerId: state.nextMarkerId,
        markersRevision: state.markersRevision + 1,
        mode: state.mode,
        silence: state.silence,
        interval: state.interval,
        template: state.template,
        encoders: state.encoders,
        folder: state.folderChosen ? state.folder : null,
        folderChosen: state.folderChosen,
      };

    case "tableStarted":
      if (action.session !== state.session) return state;
      return { ...state, tableJobId: action.jobId, tableProgress: 0, tableError: null };

    case "tableProgress":
      if (action.jobId !== state.tableJobId) return state;
      return { ...state, tableProgress: action.secs };

    case "tableLoaded":
      if (action.session !== state.session) return state;
      return { ...state, table: action.table, tableJobId: null, tableError: null };

    case "tableFailed":
      if (action.session !== state.session) return state;
      return { ...state, tableJobId: null, tableError: action.error };

    case "peaksLoaded":
      if (action.session !== state.session) return state;
      return { ...state, peaks: action.peaks, peaksError: null };

    case "peaksFailed":
      if (action.session !== state.session) return state;
      return { ...state, peaksError: action.error };

    case "notice":
      return { ...state, notice: action.notice };

    case "previewChecking":
      if (action.session !== state.session) return state;
      return { ...state, preview: { kind: "checking", request: action.request } };

    case "previewDecided":
      if (!forPreview(state, action.session, action.request)) return state;
      return {
        ...state,
        preview: action.playable
          ? { kind: "measuring", request: action.request }
          : { kind: "fallback", request: action.request, audio: action.audio },
      };

    case "originMeasured":
      if (!forPreview(state, action.session, action.request)) return state;
      if (state.preview.kind !== "measuring") return state;
      return {
        ...state,
        preview: { kind: "playable", request: action.request, firstFrame: action.firstFrame },
      };

    case "audioFailed":
      if (!forPreview(state, action.session, action.request)) return state;
      if (state.preview.kind !== "fallback") return state;
      return { ...state, preview: { ...state.preview, audio: false } };

    case "copyStarted":
      return { ...state, copy: { kind: "creating", jobId: action.jobId, fraction: 0 } };

    case "copyProgress":
      if (state.copy.kind !== "creating" || state.copy.jobId !== action.jobId) return state;
      return { ...state, copy: { ...state.copy, fraction: action.fraction } };

    case "copyFinished":
      if (state.copy.kind !== "creating" || state.copy.jobId !== action.jobId) return state;
      if (action.copy) {
        return { ...state, copy: { kind: "ready", id: action.copy.id, path: action.copy.path } };
      }
      return {
        ...state,
        copy: action.error ? { kind: "failed", error: action.error } : { kind: "none" },
      };

    case "markerAdded": {
      const table = state.table;
      if (!table) return state;
      if (!isValidFrame(table, action.frame)) {
        return {
          ...state,
          notice: {
            title: "A marker cannot sit on the first or last frame.",
            description: null,
          },
        };
      }
      if (state.markers.some((m) => m.frame === action.frame)) {
        return {
          ...state,
          notice: { title: "There is already a marker on this frame.", description: null },
        };
      }
      const id = `m${state.nextMarkerId}`;
      return withMarkers(state, [...state.markers, { id, frame: action.frame, suggested: false }], {
        nextMarkerId: state.nextMarkerId + 1,
        selectedMarkerId: id,
        notice: null,
      });
    }

    case "markerMoved": {
      const table = state.table;
      const marker = state.markers.find((m) => m.id === action.id);
      if (!table || !marker) return state;
      const target = Math.min(frameCount(table) - 1, Math.max(1, Math.round(action.frame)));
      if (target === marker.frame || state.markers.some((m) => m.frame === target)) {
        // Unchanged or refused: the marker returns to where it was.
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

    case "segmentSelected": {
      // Part n starts at marker n - 1; part 1 at the start of the file.
      const marker = action.index !== null ? state.markers[action.index - 2] : undefined;
      return { ...state, selectedSegment: action.index, selectedMarkerId: marker?.id ?? null };
    }

    case "markersReplaced": {
      const table = state.table;
      if (!table) return state;
      const frames = [...new Set(action.frames)].filter((f) => isValidFrame(table, f));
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

    case "cutModeChanged":
      if (action.mode === state.cutMode) return state;
      return { ...state, cutMode: action.mode, fallback: "ask", plan: null, planError: null };

    case "fallbackChosen":
      return { ...state, fallback: action.fallback };

    case "encodersChecking":
      return { ...state, encoders: { kind: "checking" } };

    case "encodersChecked":
      return { ...state, encoders: { kind: "checked", support: action.support } };

    case "encodersFailed":
      return { ...state, encoders: { kind: "failed", error: action.error } };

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
