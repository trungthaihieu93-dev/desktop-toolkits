// The media converter's state as one pure reducer, so its behaviour is testable without rendering.
// Choices the user has not made stay null and resolve to the design's defaults, so a late answer
// (the encoder check, the remux offers) can change a default but never a choice. Every
// asynchronous result carries the file session, encoder check, plan request or job it answers,
// and a result for an earlier one is ignored.
import { dirName } from "@/lib/format";
import type {
  AppError,
  AudioCodec,
  ConversionPlan,
  ConversionResult,
  EncoderSupport,
  MediaInfo,
  Quality,
  Resolution,
  Target,
  VideoCodec,
} from "@/lib/ipc";
import {
  audioCodecs,
  codecState,
  formatRows,
  mp4Works,
  pairedAudio,
  resolutionAllowed,
  sameFormat,
  sentence,
  videoCodecs,
  type EncoderCheck,
  type Fit,
  type FormatChoice,
  type OsCodec,
  type OutputKind,
  type RemuxOffer,
} from "./format-options";

/** Why the last file could not be opened. The file open before it, if any, stays open. */
export interface FileProblem {
  error: AppError;
  path: string;
}

export interface Notice {
  title: string;
  description: string;
}

export type RunState =
  | { kind: "idle" }
  /** The output exists: replace it or go back. */
  | { kind: "confirm"; name: string }
  | { kind: "running"; jobId: string; plan: ConversionPlan; fraction: number; cancelling: boolean }
  | { kind: "finished"; plan: ConversionPlan; result: ConversionResult };

export interface ConverterState {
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
  /** The remuxes Rust accepted for this file; null while it is asked. */
  remux: RemuxOffer[] | null;
  /** Number of the latest encoder check; answers to an earlier one are ignored. */
  encoderRequest: number;
  encoders: EncoderCheck;
  /** Whether each available operating-system encoder suits this file. */
  fits: Partial<Record<OsCodec, Fit>>;
  kind: OutputKind;
  /** The user's choices; null means the default. */
  format: FormatChoice | null;
  codec: VideoCodec | null;
  audio: AudioCodec | null;
  resolution: Resolution;
  quality: Quality;
  folder: string | null;
  folderChosen: boolean;
  /** The output name without its extension, once the user edits it. */
  stem: string;
  stemEdited: boolean;
  /** Number of the latest plan request, and of the request the plan or error answers. */
  planRequest: number;
  plannedRequest: number;
  plan: ConversionPlan | null;
  planError: AppError | null;
  run: RunState;
}

export const initialState: ConverterState = {
  session: 0,
  loadingSession: 0,
  info: null,
  loadingPath: null,
  fileProblem: null,
  notice: null,
  remux: null,
  encoderRequest: 0,
  encoders: { kind: "unchecked" },
  fits: {},
  kind: "video",
  format: null,
  codec: null,
  audio: null,
  resolution: "source",
  quality: "balanced",
  folder: null,
  folderChosen: false,
  stem: "",
  stemEdited: false,
  planRequest: 0,
  plannedRequest: 0,
  plan: null,
  planError: null,
  run: { kind: "idle" },
};

export type Action =
  | { type: "fileLoading"; session: number; path: string }
  | { type: "fileLoaded"; session: number; info: MediaInfo }
  | { type: "fileFailed"; session: number; problem: FileProblem }
  | { type: "notice"; notice: Notice | null }
  | { type: "remuxChecked"; session: number; offers: RemuxOffer[] }
  | { type: "encodersChecking"; request: number }
  | { type: "encodersChecked"; request: number; support: EncoderSupport }
  | { type: "encodersFailed"; request: number; error: AppError }
  | { type: "fitChecked"; session: number; request: number; codec: OsCodec; fit: Fit }
  | { type: "kindChosen"; kind: OutputKind }
  | { type: "formatChosen"; choice: FormatChoice }
  | { type: "codecChosen"; codec: VideoCodec }
  | { type: "audioChosen"; codec: AudioCodec }
  | { type: "resolutionChosen"; resolution: Resolution }
  | { type: "qualityChosen"; quality: Quality }
  | { type: "folderChosen"; path: string }
  | { type: "stemChanged"; stem: string }
  | { type: "planRequested"; request: number }
  | { type: "planLoaded"; request: number; plan: ConversionPlan }
  | { type: "planFailed"; request: number; error: AppError }
  | { type: "runConfirm"; name: string }
  | { type: "runStarted"; jobId: string; plan: ConversionPlan }
  | { type: "runProgress"; jobId: string; fraction: number }
  | { type: "runCancelling" }
  | { type: "runFinished"; jobId: string; result: ConversionResult }
  | { type: "runDismissed" };

// ----- selectors -------------------------------------------------------------------------------

/** The output kind in effect: a file without video converts to audio only. */
export function currentKind(state: ConverterState): OutputKind {
  return state.info?.video ? state.kind : "audio";
}

/** The format in effect: the user's choice, or the design's default. Video sources default to
 *  MP4 when an MP4 encoder works here, otherwise WebM; audio defaults to MP3. Remux never is. */
export function currentFormat(state: ConverterState): FormatChoice | null {
  const info = state.info;
  if (!info) return null;
  const kind = currentKind(state);
  const chosen = state.format;
  if (chosen && formatRows(info, kind, state.remux).some((r) => sameFormat(r.choice, chosen))) {
    return chosen;
  }
  if (kind === "audio") return { kind: "audio", format: "mp3" };
  return {
    kind: "video",
    format: mp4Works(state.encoders, state.fits) === false ? "webm" : "mp4",
  };
}

/** The video codec in effect: the user's choice while it can be used, otherwise the first one
 *  of the format that can; null when none can (yet). */
export function currentCodec(state: ConverterState): VideoCodec | null {
  const format = currentFormat(state);
  if (format?.kind !== "video") return null;
  const usable = videoCodecs(format.format).filter(
    (c) => codecState(c, state.encoders, state.fits).kind === "available",
  );
  if (state.codec && usable.includes(state.codec)) return state.codec;
  return usable[0] ?? null;
}

/** The audio codec in effect for a video format. */
export function currentAudio(state: ConverterState): AudioCodec | null {
  const format = currentFormat(state);
  if (format?.kind !== "video") return null;
  if (state.audio && audioCodecs(format.format).includes(state.audio)) return state.audio;
  const codec = currentCodec(state);
  return pairedAudio(format.format, codec ?? videoCodecs(format.format)[0]);
}

export function currentResolution(state: ConverterState): Resolution {
  const height = state.info?.video?.height;
  if (height === undefined || !resolutionAllowed(state.resolution, height)) return "source";
  return state.resolution;
}

/** What to write, or null while the choices are incomplete (no usable codec yet). */
export function currentTarget(state: ConverterState): Target | null {
  const format = currentFormat(state);
  if (!format || !state.info) return null;
  switch (format.kind) {
    case "remux":
      return { kind: "remux", container: format.container };
    case "audio":
      return { kind: "audio", format: format.format, quality: state.quality };
    case "video": {
      const codec = currentCodec(state);
      if (!codec) return null;
      return {
        kind: "video",
        format: format.format,
        codec,
        resolution: currentResolution(state),
        quality: state.quality,
        audio: state.info.audio.length > 0 ? currentAudio(state) : null,
      };
    }
  }
}

/** The output name without its extension that the request carries: empty for the default. */
export const requestedStem = (state: ConverterState) => (state.stemEdited ? state.stem : "");

/** Why the conversion cannot start, or null when it can. */
export function convertBlocker(state: ConverterState): string | null {
  if (!state.info) return "Open a file first.";
  const format = currentFormat(state);
  if (format?.kind === "video" && !currentCodec(state)) {
    const waiting = videoCodecs(format.format).some(
      (c) => codecState(c, state.encoders, state.fits).kind === "checking",
    );
    return waiting ? "Waiting for the encoder check." : "Choose a video codec that works here.";
  }
  if (state.planError?.code === "wouldOverwriteSource") {
    return "This is the source file, which is never overwritten.";
  }
  if (state.planError) return "Fix the problem shown above first.";
  if (!state.plan || state.plannedRequest !== state.planRequest) {
    return "Preparing the output name…";
  }
  if (state.plan.unavailable) return sentence(state.plan.unavailable);
  if (state.run.kind !== "idle") return "A conversion is already running.";
  return null;
}

// ----- reducer ---------------------------------------------------------------------------------

/** Choices that belong to one file. */
const perFile = {
  remux: null,
  fits: {},
  kind: "video",
  format: null,
  codec: null,
  audio: null,
  resolution: "source",
  quality: "balanced",
  stem: "",
  stemEdited: false,
  plan: null,
  planError: null,
} satisfies Partial<ConverterState>;

export function reducer(state: ConverterState, action: Action): ConverterState {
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
        ...state,
        ...perFile,
        session: action.session,
        info: action.info,
        loadingPath: null,
        folder: state.folderChosen ? state.folder : dirName(action.info.path),
      };

    case "fileFailed":
      // The previously open file, if any, stays open with its settings, and its results still
      // arrive.
      if (action.session !== state.loadingSession) return state;
      return { ...state, loadingPath: null, fileProblem: action.problem };

    case "notice":
      return { ...state, notice: action.notice };

    case "remuxChecked":
      if (action.session !== state.session) return state;
      return { ...state, remux: action.offers };

    case "encodersChecking":
      return {
        ...state,
        encoderRequest: action.request,
        encoders: { kind: "checking" },
        fits: {},
      };

    case "encodersChecked":
      if (action.request !== state.encoderRequest) return state;
      return { ...state, encoders: { kind: "checked", support: action.support } };

    case "encodersFailed":
      if (action.request !== state.encoderRequest) return state;
      return { ...state, encoders: { kind: "failed", error: action.error } };

    case "fitChecked":
      if (action.session !== state.session || action.request !== state.encoderRequest) {
        return state;
      }
      return { ...state, fits: { ...state.fits, [action.codec]: action.fit } };

    case "kindChosen":
      if (!state.info || action.kind === currentKind(state)) return state;
      if (action.kind === "video" && !state.info.video) return state;
      return { ...state, kind: action.kind, format: null };

    case "formatChosen": {
      const info = state.info;
      if (!info) return state;
      const kind =
        action.choice.kind === "remux" ? (info.video ? "video" : "audio") : action.choice.kind;
      if (!formatRows(info, kind, state.remux).some((r) => sameFormat(r.choice, action.choice))) {
        return state;
      }
      return { ...state, kind, format: action.choice };
    }

    case "codecChosen":
      if (codecState(action.codec, state.encoders, state.fits).kind !== "available") return state;
      return { ...state, codec: action.codec };

    case "audioChosen":
      return { ...state, audio: action.codec };

    case "resolutionChosen": {
      const height = state.info?.video?.height;
      if (height === undefined || !resolutionAllowed(action.resolution, height)) return state;
      return { ...state, resolution: action.resolution };
    }

    case "qualityChosen":
      return { ...state, quality: action.quality };

    case "folderChosen":
      return { ...state, folder: action.path, folderChosen: true };

    case "stemChanged":
      return { ...state, stem: action.stem, stemEdited: true };

    case "planRequested":
      return { ...state, planRequest: action.request };

    case "planLoaded":
      if (action.request !== state.planRequest) return state;
      return { ...state, plan: action.plan, planError: null, plannedRequest: action.request };

    case "planFailed":
      if (action.request !== state.planRequest) return state;
      return { ...state, plan: null, planError: action.error, plannedRequest: action.request };

    case "runConfirm":
      if (state.run.kind !== "idle" && state.run.kind !== "running") return state;
      return { ...state, run: { kind: "confirm", name: action.name } };

    case "runStarted":
      return {
        ...state,
        run: {
          kind: "running",
          jobId: action.jobId,
          plan: action.plan,
          fraction: 0,
          cancelling: false,
        },
      };

    case "runProgress":
      if (state.run.kind !== "running" || state.run.jobId !== action.jobId) return state;
      return { ...state, run: { ...state.run, fraction: action.fraction } };

    case "runCancelling":
      if (state.run.kind !== "running") return state;
      return { ...state, run: { ...state.run, cancelling: true } };

    case "runFinished":
      if (state.run.kind !== "running" || state.run.jobId !== action.jobId) return state;
      return { ...state, run: { kind: "finished", plan: state.run.plan, result: action.result } };

    case "runDismissed":
      return { ...state, run: { kind: "idle" } };
  }
}
