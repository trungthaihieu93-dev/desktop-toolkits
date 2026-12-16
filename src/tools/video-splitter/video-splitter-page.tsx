import { CircleX, Film, TriangleAlert, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { PageHeader } from "@/app/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { baseName, formatMillis, parseClock } from "@/lib/format";
import {
  buildVideoSplitPlan,
  cancelJob,
  computePeaks,
  createPreviewCopy,
  detectSilence,
  discardPreviewCopy,
  encoderSupport,
  executeVideoSplit,
  frameJpeg,
  frameTable,
  generateMarkers,
  mediaUrl,
  newJobId,
  onFileDrop,
  pickOutputFolder,
  pickVideoFile,
  probeMedia,
  revealInFolder,
  toAppError,
  type AppError,
  type ErrorCode,
  type FrameTable,
  type MediaInfo,
  type SplitProgress,
} from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { messageFor, type ErrorMessage } from "../shared/error-messages";
import { codecLabel, containerLabel } from "../shared/media-labels";
import { ModePanel } from "../shared/mode-panel";
import { OutputSettings } from "../shared/output-settings";
import { SegmentList, type SegmentRow } from "../shared/segment-list";
import {
  ConfirmDialog,
  ConflictDialog,
  ProgressDialog,
  ResultDialog,
} from "../shared/split-dialogs";
import type { Mode } from "../shared/split-types";
import { maxZoom, peakCountFor, type MediaWaveformHandle } from "../shared/waveform-adapter";
import { CutModePanel } from "./cut-mode-panel";
import { markerStep, shortcutFor, stepFrom, type Step } from "./frame-navigation";
import {
  endSecs,
  frameAtMediaTime,
  keyframeAtOrBefore,
  measureFirstFrame,
  nearestFrame,
  nextPresentedTime,
  originFrom,
  seekTimeFor,
  toMediaTime,
} from "./media-time";
import { audioPreviewable, checkPlayability, platformOf } from "./playability";
import { THUMBNAIL, type ThumbnailSource } from "./timeline-overlays";
import { VideoPreview, type StillSource } from "./video-preview";
import {
  initialState,
  needsEncoderCheck,
  reducer,
  splitBlocker,
  type FileProblem,
} from "./video-splitter-reducer";
import { VideoTimeline, type Ghost } from "./video-timeline";

const PLAN_DEBOUNCE_MS = 250;
const TOKENS = "{name} {title} {index} {count} {start}";
const MANUAL_HINT =
  "Drag markers on the timeline, or select one and use ← → to move it by one frame (Shift: to a keyframe).";

/** The split's failures in the video splitter's words. */
const SPLIT_MESSAGES: Partial<Record<ErrorCode, ErrorMessage>> = {
  engineFailed: {
    title: "The split failed in the media engine",
    description:
      "The engine stopped while writing a part. Try again; if it fails again, the file may be damaged.",
  },
};
const splitMessage = (error: AppError) => messageFor(error, SPLIT_MESSAGES);

function describeProgress(progress: SplitProgress): string {
  return `Writing part ${progress.segmentIndex} of ${progress.segmentCount}: ${progress.fileName}`;
}

/** Title, next step and severity of a file that could not be opened. */
function fileProblemMessage(
  problem: FileProblem,
  openName: string | null,
): ErrorMessage & { warning: boolean } {
  const name = baseName(problem.path);
  if (problem.kind === "noVideo") {
    const stillOpen = openName ? ` ${openName} is still open.` : "";
    return {
      title: "No video in this file",
      description: `“${name}” has no video stream.${stillOpen} To convert audio, use the Media Converter.`,
      warning: false,
    };
  }
  const { error } = problem;
  switch (error.code) {
    case "fileNotFound":
      return {
        title: "File not found",
        description: `“${name}” was moved or deleted. Choose the file again.`,
        warning: false,
      };
    case "notMedia":
      return {
        title: "Can't read this file as video",
        description: `“${name}” is not a media file, whatever its name says. Choose a different file.`,
        warning: false,
      };
    case "engineUnavailable":
    case "engineDependencyMissing":
      return { title: "Video engine unavailable", description: error.message, warning: true };
    default:
      return { ...messageFor(error), warning: false };
  }
}

function fileDetails(info: MediaInfo): string {
  const video = info.video;
  const fps = video?.frameRate ? `${Number(video.frameRate.toFixed(2))} fps` : null;
  return [
    containerLabel(info.container),
    info.durationSecs !== null ? formatMillis(info.durationSecs) : null,
    video ? `${video.width} × ${video.height}` : null,
    fps,
    video ? codecLabel(video.codec) : null,
    info.audio[0] ? codecLabel(info.audio[0].codec) : "No audio",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function VideoSplitterPage() {
  const [state, dispatch] = useReducer(reducer, initialState);
  // The latest state for event handlers and async callbacks, updated after each commit.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  });
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveform = useRef<MediaWaveformHandle | null>(null);
  const sessions = useRef(0);
  const planRequests = useRef(0);
  const previewRequests = useRef(0);
  const jobs = useRef<{ table: string | null; peaks: string | null }>({ table: null, peaks: null });
  // The playhead in media seconds; the ref is read by handlers between renders.
  const [playhead, setPlayhead] = useState(0);
  const playheadRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const platform = useMemo(() => platformOf(navigator.userAgent), []);
  const { info, table, preview } = state;
  const path = info?.path ?? null;

  const origin = table && preview.kind === "playable" ? originFrom(table, preview.firstFrame) : 0;
  const frame = table ? frameAtMediaTime(table, playhead, origin) : 0;
  const cutDuration = table ? endSecs(table) : (info?.durationSecs ?? 0);

  const movePlayhead = useCallback((mediaSecs: number) => {
    playheadRef.current = mediaSecs;
    setPlayhead(mediaSecs);
  }, []);

  // ----- opening and closing files -------------------------------------------------------

  const cancelFileJobs = useCallback(() => {
    for (const jobId of [jobs.current.table, jobs.current.peaks]) {
      if (jobId) void cancelJob(jobId).catch(() => {});
    }
    jobs.current = { table: null, peaks: null };
    const s = stateRef.current;
    if (s.silenceJobId) void cancelJob(s.silenceJobId).catch(() => {});
    if (s.copy.kind === "creating") void cancelJob(s.copy.jobId).catch(() => {});
    // The preview copy belongs to the file and goes with it.
    if (s.copy.kind === "ready") void discardPreviewCopy(s.copy.id).catch(() => {});
  }, []);

  // Leaving the tool closes the file.
  useEffect(() => cancelFileJobs, [cancelFileJobs]);

  const load = useCallback(
    async (filePath: string) => {
      const session = ++sessions.current;
      dispatch({ type: "fileLoading", session, path: filePath });
      let probed: MediaInfo;
      try {
        probed = await probeMedia(filePath);
      } catch (error) {
        dispatch({
          type: "fileFailed",
          session,
          problem: { kind: "error", error: toAppError(error), path: filePath },
        });
        return;
      }
      if (sessions.current !== session) return;
      if (!probed.video) {
        dispatch({ type: "fileFailed", session, problem: { kind: "noVideo", path: filePath } });
        return;
      }
      cancelFileJobs();
      dispatch({ type: "fileLoaded", session, info: probed });
      movePlayhead(0);
      setPlaying(false);
      setZoom(0);

      const tableJob = newJobId("frames");
      jobs.current.table = tableJob;
      dispatch({ type: "tableStarted", session, jobId: tableJob });
      frameTable(tableJob, filePath, (secs) =>
        dispatch({ type: "tableProgress", jobId: tableJob, secs }),
      )
        .then((loaded) => dispatch({ type: "tableLoaded", session, table: loaded }))
        .catch((error: unknown) => {
          const appError = toAppError(error);
          if (appError.code !== "cancelled")
            dispatch({ type: "tableFailed", session, error: appError });
        });

      if (probed.audio.length > 0) {
        const peaksJob = newJobId("peaks");
        jobs.current.peaks = peaksJob;
        computePeaks(peaksJob, filePath, peakCountFor(probed.durationSecs ?? 0), 0)
          .then((peaks) => dispatch({ type: "peaksLoaded", session, peaks }))
          .catch((error: unknown) => {
            const appError = toAppError(error);
            if (appError.code !== "cancelled")
              dispatch({ type: "peaksFailed", session, error: appError });
          });
      }
    },
    [cancelFileJobs, movePlayhead],
  );

  const closeFile = useCallback(() => {
    cancelFileJobs();
    sessions.current++;
    dispatch({ type: "fileClosed" });
  }, [cancelFileJobs]);

  const openPath = useCallback(
    (filePath: string) => {
      const s = stateRef.current;
      if (s.info && s.markers.length > 0) {
        dispatch({ type: "confirmRequested", confirm: { kind: "replace-file", path: filePath } });
      } else {
        void load(filePath);
      }
    },
    [load],
  );

  const openViaDialog = useCallback(async () => {
    const picked = await pickVideoFile();
    if (picked) openPath(picked);
  }, [openPath]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let active = true;
    onFileDrop((event) => {
      if (event.kind === "over") setDropping(true);
      else if (event.kind === "leave") setDropping(false);
      else {
        setDropping(false);
        if (event.paths.length !== 1) {
          dispatch({
            type: "notice",
            notice: {
              title: "Drop one file at a time",
              description: "The video splitter opens one file at a time. Nothing was opened.",
            },
          });
        } else {
          openPath(event.paths[0]);
        }
      }
    })
      .then((stop) => (active ? (unsubscribe = stop) : stop()))
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [openPath]);

  // ----- preview -------------------------------------------------------------------------

  const src = info ? mediaUrl(state.copy.kind === "ready" ? state.copy.path : info.path) : null;
  const audioCodec = info?.audio[0]?.codec ?? null;

  // Decide from the preview's own events whether it plays, then read where its first frame sits
  // on its own timeline. A new source (the preview copy) is checked again.
  useEffect(() => {
    const video = videoRef.current;
    if (!src || !video) return;
    const request = ++previewRequests.current;
    const session = stateRef.current.session;
    dispatch({ type: "previewChecking", session, request });
    const controller = new AbortController();
    void checkPlayability(video, controller.signal).then(async (result) => {
      if (controller.signal.aborted) return;
      const playable = result === "playable";
      const audio = audioCodec !== null && audioPreviewable(audioCodec, platform);
      dispatch({ type: "previewDecided", session, request, playable, audio });
      if (!playable) return;
      const firstFrame = await measureFirstFrame(video);
      if (controller.signal.aborted) return;
      // Measuring seeked to the start; go back to where the playhead was.
      if (playheadRef.current > 0) video.currentTime = playheadRef.current;
      dispatch({ type: "originMeasured", session, request, firstFrame });
    });
    return () => controller.abort();
  }, [src, audioCodec, platform, state.session]);

  const clock =
    preview.kind === "playable"
      ? "video"
      : preview.kind === "fallback"
        ? preview.audio
          ? "audio"
          : "video"
        : null;
  const canPlay = preview.kind === "playable" || (preview.kind === "fallback" && preview.audio);

  const createCopy = useCallback(async () => {
    const s = stateRef.current;
    if (!s.info || s.copy.kind === "creating") return;
    const jobId = newJobId("preview");
    dispatch({ type: "copyStarted", jobId });
    try {
      const copy = await createPreviewCopy(jobId, s.info.path, (fraction) =>
        dispatch({ type: "copyProgress", jobId, fraction }),
      );
      const now = stateRef.current;
      if (now.copy.kind === "creating" && now.copy.jobId === jobId) {
        dispatch({ type: "copyFinished", jobId, copy, error: null });
      } else {
        // The file changed meanwhile: the copy is of no use.
        void discardPreviewCopy(copy.id).catch(() => {});
      }
    } catch (error) {
      const appError = toAppError(error);
      dispatch({
        type: "copyFinished",
        jobId,
        copy: null,
        error: appError.code === "cancelled" ? null : appError,
      });
    }
  }, []);

  const cancelCopy = useCallback(() => {
    const copy = stateRef.current.copy;
    if (copy.kind === "creating") void cancelJob(copy.jobId).catch(() => {});
  }, []);

  const stills: StillSource = useMemo(
    () => ({
      newJobId: () => newJobId("still"),
      fetch: (jobId, secs, width, exact) =>
        path ? frameJpeg(jobId, path, secs, width, exact) : Promise.reject(new Error("no file")),
      cancel: (jobId) => void cancelJob(jobId).catch(() => {}),
      decode: (jpeg) => createImageBitmap(jpeg),
    }),
    [path],
  );

  const thumbnails: ThumbnailSource = useMemo(
    () => ({
      newJobId: () => newJobId("still"),
      fetch: (jobId, keyframe) => {
        const t = stateRef.current.table;
        if (!path || !t) return Promise.reject(new Error("no frame table"));
        const width = Math.min(1920, Math.round(THUMBNAIL.width * (window.devicePixelRatio || 1)));
        return frameJpeg(jobId, path, t.times[keyframe], width, false);
      },
      cancel: (jobId) => void cancelJob(jobId).catch(() => {}),
      decode: (jpeg) => createImageBitmap(jpeg),
    }),
    [path],
  );

  // ----- playhead and frames -------------------------------------------------------------

  const seekMedia = useCallback(
    (mediaSecs: number) => {
      const handle = waveform.current;
      if (handle) handle.seek(mediaSecs);
      else if (videoRef.current && stateRef.current.preview.kind === "playable") {
        videoRef.current.currentTime = mediaSecs;
      }
      movePlayhead(mediaSecs);
    },
    [movePlayhead],
  );

  /** Shows `target`: seeks to the middle of the frame, then reads the frame actually shown. */
  const seekFrame = useCallback(
    (target: number) => {
      const s = stateRef.current;
      const t = s.table;
      if (!t) return;
      const firstFrame = s.preview.kind === "playable" ? s.preview.firstFrame : null;
      const o = s.preview.kind === "playable" ? originFrom(t, firstFrame) : 0;
      seekMedia(seekTimeFor(t, target, o));
      const video = videoRef.current;
      if (video && s.preview.kind === "playable") {
        void nextPresentedTime(video, 1_000).then((shown) => {
          if (shown === null || stateRef.current.table !== t) return;
          if (frameAtMediaTime(t, shown, o) !== target) movePlayhead(shown);
        });
      }
    },
    [seekMedia, movePlayhead],
  );

  const step = useCallback(
    (s: Step) => {
      const t = stateRef.current.table;
      if (!t) return;
      const o = stateRef.current.preview;
      const current = frameAtMediaTime(
        t,
        playheadRef.current,
        o.kind === "playable" ? originFrom(t, o.firstFrame) : 0,
      );
      seekFrame(stepFrom(t, current, s));
    },
    [seekFrame],
  );

  const playPause = useCallback(() => {
    const p = stateRef.current.preview;
    // Neither the video nor an audio-only clock plays: nothing to start.
    if (p.kind !== "playable" && !(p.kind === "fallback" && p.audio)) return;
    const handle = waveform.current;
    if (handle) return handle.playPause();
    const video = videoRef.current;
    if (!video || p.kind !== "playable") return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }, []);

  // ----- markers -------------------------------------------------------------------------

  const currentFrame = useCallback(() => {
    const s = stateRef.current;
    if (!s.table) return null;
    const o = s.preview.kind === "playable" ? originFrom(s.table, s.preview.firstFrame) : 0;
    return frameAtMediaTime(s.table, playheadRef.current, o);
  }, []);

  const addMarkerAtPlayhead = useCallback(() => {
    const f = currentFrame();
    if (f !== null) dispatch({ type: "markerAdded", frame: f });
  }, [currentFrame]);

  const deleteSelected = useCallback(() => {
    const id = stateRef.current.selectedMarkerId;
    if (id) dispatch({ type: "markerDeleted", id });
  }, []);

  const moveMarkerBy = useCallback((id: string, s: Step) => {
    const { table: t, markers } = stateRef.current;
    const marker = markers.find((m) => m.id === id);
    if (!t || !marker) return;
    dispatch({ type: "markerMoved", id, frame: markerStep(t, marker.frame, s) });
  }, []);

  const moveMarkerTo = useCallback((id: string, cutSecs: number) => {
    const t = stateRef.current.table;
    if (t) dispatch({ type: "markerMoved", id, frame: nearestFrame(t, cutSecs) });
  }, []);

  const editPartStart = useCallback(
    (index: number, text: string) => {
      const marker = stateRef.current.markers[index - 2];
      const secs = parseClock(text);
      if (!marker) return;
      if (secs === null) {
        dispatch({
          type: "notice",
          notice: { title: "Type a time such as 0:08:01.267.", description: null },
        });
        return;
      }
      moveMarkerTo(marker.id, secs);
    },
    [moveMarkerTo],
  );

  const replaceMarkersFromTimes = useCallback(
    (t: FrameTable, times: number[], suggested: boolean) => {
      dispatch({
        type: "markersReplaced",
        frames: times.map((secs) => nearestFrame(t, secs)),
        suggested,
      });
    },
    [],
  );

  const detect = useCallback(
    async (confirmed: boolean) => {
      const s = stateRef.current;
      if (!s.info || !s.table) return;
      if (s.markers.length > 0 && !confirmed) {
        dispatch({
          type: "confirmRequested",
          confirm: { kind: "replace-markers", source: "silence", count: s.markers.length },
        });
        return;
      }
      const { info: current, table: t } = s;
      const jobId = newJobId("silence");
      dispatch({ type: "silenceStarted", jobId });
      try {
        const result = await detectSilence(jobId, current.path, s.silence, 0);
        if (stateRef.current.silenceJobId !== jobId || stateRef.current.info !== current) return;
        replaceMarkersFromTimes(t, result.markers, true);
        dispatch({ type: "silenceFinished", jobId, error: null });
      } catch (error) {
        const appError = toAppError(error);
        dispatch({
          type: "silenceFinished",
          jobId,
          error: appError.code === "cancelled" ? null : appError,
        });
      }
    },
    [replaceMarkersFromTimes],
  );

  const generate = useCallback(
    async (confirmed: boolean) => {
      const s = stateRef.current;
      if (!s.info || !s.table) return;
      if (s.markers.length > 0 && !confirmed) {
        dispatch({
          type: "confirmRequested",
          confirm: { kind: "replace-markers", source: "interval", count: s.markers.length },
        });
        return;
      }
      const { info: current, table: t } = s;
      const { kind, minutes, seconds, parts } = s.interval;
      try {
        const times = await generateMarkers(
          endSecs(t),
          kind === "every"
            ? { kind: "interval", intervalSecs: minutes * 60 + seconds }
            : { kind: "equalParts", parts },
        );
        if (stateRef.current.info !== current) return;
        replaceMarkersFromTimes(t, times, false);
        dispatch({ type: "intervalFailed", error: null });
      } catch (error) {
        dispatch({ type: "intervalFailed", error: toAppError(error) });
      }
    },
    [replaceMarkersFromTimes],
  );

  // ----- encoders and plan preview -------------------------------------------------------

  const waitsForEncoders = needsEncoderCheck(state);
  useEffect(() => {
    if (!waitsForEncoders || stateRef.current.encoders.kind !== "unchecked") return;
    dispatch({ type: "encodersChecking" });
    encoderSupport()
      .then((support) => dispatch({ type: "encodersChecked", support }))
      .catch((error: unknown) => dispatch({ type: "encodersFailed", error: toAppError(error) }));
  }, [waitsForEncoders]);

  const runIdle = state.run.kind === "idle";
  const encodersSettled = !waitsForEncoders || state.encoders.kind !== "checking";
  useEffect(() => {
    const s = stateRef.current;
    if (!s.info || !s.table || !s.folder || s.markers.length === 0 || !encodersSettled) {
      dispatch({ type: "planCleared" });
      return;
    }
    const request = ++planRequests.current;
    dispatch({ type: "planRequested", request });
    const planned = {
      path: s.info.path,
      markers: s.markers.map((m) => m.frame),
      mode: s.cutMode,
      fallback: s.fallback,
      template: s.template,
      outputDir: s.folder,
    };
    const timer = setTimeout(() => {
      buildVideoSplitPlan(planned)
        .then((plan) => dispatch({ type: "planLoaded", request, plan }))
        .catch((error: unknown) =>
          dispatch({ type: "planFailed", request, error: toAppError(error) }),
        );
    }, PLAN_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [
    state.info,
    state.table,
    state.folder,
    state.template,
    state.markersRevision,
    state.cutMode,
    state.fallback,
    encodersSettled,
    runIdle,
  ]);

  // ----- split ---------------------------------------------------------------------------

  const split = useCallback(async (confirmedOverwrites: string[]) => {
    const s = stateRef.current;
    if (!s.info || !s.folder) return;
    const jobId = newJobId("split");
    dispatch({ type: "runStarted", jobId });
    try {
      const result = await executeVideoSplit(
        jobId,
        {
          path: s.info.path,
          markers: s.markers.map((m) => m.frame),
          mode: s.cutMode,
          fallback: s.fallback,
          template: s.template,
          outputDir: s.folder,
          confirmedOverwrites,
        },
        (progress) => dispatch({ type: "runProgress", jobId, progress }),
      );
      if (result.status === "conflicts")
        dispatch({ type: "runConflicts", names: result.conflicts });
      else dispatch({ type: "runFinished", jobId, result });
    } catch (error) {
      dispatch({
        type: "runFinished",
        jobId,
        result: { status: "failed", written: [], conflicts: [], error: toAppError(error) },
      });
    }
  }, []);

  const cancelSplit = useCallback(() => {
    const run = stateRef.current.run;
    if (run.kind !== "running") return;
    dispatch({ type: "runCancelling" });
    void cancelJob(run.jobId).catch(() => {});
  }, []);

  // ----- parts ---------------------------------------------------------------------------

  const { markers, cutMode } = state;
  const rows: SegmentRow[] = useMemo(() => {
    if (!table) return [];
    const starts = [
      0,
      ...markers.map((m) =>
        cutMode === "lossless" ? keyframeAtOrBefore(table, m.frame) : m.frame,
      ),
    ];
    const names =
      state.plan && state.plan.segments.length === starts.length ? state.plan.segments : null;
    return starts.map((start, i) => {
      const startSecs = table.times[start];
      const marker = i > 0 ? markers[i - 1] : null;
      return {
        index: i + 1,
        startSecs,
        endSecs: i + 1 < starts.length ? table.times[starts[i + 1]] : endSecs(table),
        fileName: names ? names[i].fileName : null,
        suggested: marker?.suggested ?? false,
        shiftSecs: marker ? table.times[marker.frame] - startSecs : null,
      };
    });
  }, [table, markers, cutMode, state.plan]);

  const ghosts: Ghost[] = useMemo(
    () =>
      cutMode === "lossless"
        ? markers.map((m, i) => ({
            markerId: m.id,
            startSecs: rows[i + 1]?.startSecs ?? 0,
            shiftSecs: rows[i + 1]?.shiftSecs ?? 0,
          }))
        : [],
    [cutMode, markers, rows],
  );

  const selectedRow = rows.find((r) => r.index === state.selectedSegment) ?? null;
  const highlight = useMemo(
    () => (selectedRow ? { start: selectedRow.startSecs, end: selectedRow.endSecs } : null),
    [selectedRow],
  );
  const selectSegment = useCallback(
    (index: number) => {
      dispatch({ type: "segmentSelected", index });
      const row = rows.find((r) => r.index === index);
      if (row) seekMedia(toMediaTime(row.startSecs, origin));
    },
    [rows, seekMedia, origin],
  );
  const playSegment = useCallback(
    (index: number) => {
      const row = rows.find((r) => r.index === index);
      if (row) {
        waveform.current?.playRange(
          toMediaTime(row.startSecs, origin),
          toMediaTime(row.endSecs, origin),
        );
      }
    },
    [rows, origin],
  );

  // ----- zoom and keyboard ---------------------------------------------------------------

  const mediaDuration = toMediaTime(cutDuration, origin);
  const zoomIn = useCallback(() => {
    if (mediaDuration <= 0) return;
    setZoom((z) =>
      Math.min(maxZoom(mediaDuration), z === 0 ? Math.max(1, 1_000 / mediaDuration) * 4 : z * 2),
    );
  }, [mediaDuration]);
  const zoomOut = useCallback(() => setZoom((z) => (z <= 1 ? 0 : z / 2)), []);
  const zoomFit = useCallback(() => setZoom(0), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const s = stateRef.current;
      if (s.confirm || s.run.kind !== "idle") return;
      const shortcut = shortcutFor(e);
      if (!shortcut) return;
      if (shortcut.kind === "open") {
        e.preventDefault();
        void openViaDialog();
        return;
      }
      if (!s.info) return;
      switch (shortcut.kind) {
        case "zoomIn":
          e.preventDefault();
          return zoomIn();
        case "zoomOut":
          e.preventDefault();
          return zoomOut();
        case "zoomFit":
          e.preventDefault();
          return zoomFit();
        case "escape":
          if (s.silenceJobId) void cancelJob(s.silenceJobId).catch(() => {});
          return;
        case "playPause":
          e.preventDefault();
          return playPause();
        case "addMarker":
          return addMarkerAtPlayhead();
        case "deleteMarker":
          if (!s.selectedMarkerId) return;
          e.preventDefault();
          return deleteSelected();
        case "step":
          if (!s.table) return;
          e.preventDefault();
          return step(shortcut.step);
        case "nudgeMarker":
          if (!s.table || !s.selectedMarkerId) return;
          e.preventDefault();
          return moveMarkerBy(s.selectedMarkerId, shortcut.step);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    openViaDialog,
    zoomIn,
    zoomOut,
    zoomFit,
    playPause,
    addMarkerAtPlayhead,
    deleteSelected,
    step,
    moveMarkerBy,
  ]);

  // ----- render --------------------------------------------------------------------------

  const fileName = info ? baseName(info.path) : "";
  const problem = state.fileProblem
    ? fileProblemMessage(state.fileProblem, info ? fileName : null)
    : null;
  const blocker = splitBlocker(state);
  const suggestionCount = markers.filter((m) => m.suggested).length;
  const planError = state.planError;
  const sourceClash =
    planError?.code === "wouldOverwriteSource" ? baseName(planError.detail ?? fileName) : null;
  const folderError = planError?.code === "folderNotWritable" ? planError : null;
  const templateError = planError && !sourceClash && !folderError ? planError : null;
  const hasAudio = (info?.audio.length ?? 0) > 0;
  const tabs: Mode[] = hasAudio ? ["manual", "interval", "silence"] : ["manual", "interval"];
  const mode = !hasAudio && state.mode === "silence" ? "manual" : state.mode;
  const timeLabel = formatMillis(table ? table.times[frame] : 0);

  return (
    <>
      <PageHeader
        title="Video Splitter"
        description="Cut a video into parts, losslessly on keyframes or frame-exact."
        actions={
          info && (
            <Button
              variant="outline"
              title="Open file… (Ctrl+O)"
              onClick={() => void openViaDialog()}
            >
              Open file…
            </Button>
          )
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pt-4 pb-6">
        {problem && (
          <Alert role="alert" variant={problem.warning ? "default" : "destructive"}>
            {problem.warning ? (
              <TriangleAlert aria-hidden="true" className="text-warning" />
            ) : (
              <CircleX aria-hidden="true" />
            )}
            <AlertTitle>{problem.title}</AlertTitle>
            <AlertDescription>{problem.description}</AlertDescription>
          </Alert>
        )}
        {state.notice && (
          <Alert role="alert">
            <TriangleAlert aria-hidden="true" className="text-warning" />
            <AlertTitle>{state.notice.title}</AlertTitle>
            {state.notice.description && (
              <AlertDescription>{state.notice.description}</AlertDescription>
            )}
          </Alert>
        )}
        {folderError && (
          <Alert role="alert" variant="destructive">
            <CircleX aria-hidden="true" />
            <AlertTitle>Folder is not writable</AlertTitle>
            <AlertDescription>
              Desktop Toolkits can't write to {folderError.detail ?? state.folder}. Nothing was
              written. Choose another folder.
            </AlertDescription>
          </Alert>
        )}

        {!info && (
          <button
            type="button"
            aria-label="Open a video file, or drop one here"
            onClick={() => void openViaDialog()}
            className={cn(
              "flex min-h-64 flex-1 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-input text-center",
              dropping && "border-primary bg-accent",
            )}
          >
            <Upload aria-hidden="true" className="size-7 text-muted-foreground" />
            <span className="text-base font-semibold">Drop a video file here</span>
            <span className="text-muted-foreground">or</span>
            <span className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground">
              Open file…
            </span>
            <span className="text-xs text-muted-foreground">
              MP4, MOV, MKV, WebM, AVI or TS. One file at a time.
            </span>
          </button>
        )}

        {state.loadingPath && (
          <p role="status" className="text-muted-foreground">
            Reading {baseName(state.loadingPath)}…
          </p>
        )}

        {info && src && (
          <>
            <section
              aria-label="File details"
              className={cn(
                "flex shrink-0 items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5",
                dropping && "border-primary",
              )}
            >
              <Film aria-hidden="true" className="size-4" />
              <span className="font-semibold">{fileName}</span>
              <span className="tabular text-muted-foreground">{fileDetails(info)}</span>
              {info.tags.title && <span className="sr-only">Title: {info.tags.title}</span>}
            </section>

            <div className="grid h-[clamp(222px,34vh,320px)] shrink-0 grid-cols-[1fr_300px] gap-3 min-[1100px]:grid-cols-[1fr_360px]">
              <VideoPreview
                src={src}
                audioSrc={preview.kind === "fallback" && preview.audio ? mediaUrl(info.path) : null}
                videoRef={videoRef}
                audioRef={audioRef}
                preview={preview}
                copy={state.copy}
                stillSecs={table ? table.times[frame] : null}
                dragging={scrubbing}
                timeLabel={timeLabel}
                stills={stills}
                onCreateCopy={() => void createCopy()}
                onCancelCopy={cancelCopy}
                onAudioError={() =>
                  dispatch({
                    type: "audioFailed",
                    session: state.session,
                    request: preview.request,
                  })
                }
                onPlayingChange={setPlaying}
                onTime={(t) => {
                  if (!waveform.current) movePlayhead(t);
                }}
              />
              <section
                aria-label="Markers"
                className="flex min-h-0 flex-col gap-2 rounded-lg border border-border bg-card p-3"
              >
                <ModePanel
                  mode={mode}
                  tabs={tabs}
                  addMarkerLabel="Add marker"
                  manualHint={MANUAL_HINT}
                  onModeChange={(m) => dispatch({ type: "modeChanged", mode: m })}
                  hasSelectedMarker={state.selectedMarkerId !== null}
                  suggestionCount={suggestionCount}
                  silence={state.silence}
                  silenceRunning={state.silenceJobId !== null}
                  silenceError={state.silenceError}
                  interval={state.interval}
                  intervalError={state.intervalError}
                  onAddMarker={addMarkerAtPlayhead}
                  onDeleteMarker={deleteSelected}
                  onSilenceChange={(options) => dispatch({ type: "silenceChanged", options })}
                  onDetectSilence={() => void detect(false)}
                  onCancelSilence={() =>
                    state.silenceJobId && void cancelJob(state.silenceJobId).catch(() => {})
                  }
                  onAcceptSuggestions={() => dispatch({ type: "suggestionsAccepted" })}
                  onDiscardSuggestions={() => dispatch({ type: "suggestionsDiscarded" })}
                  onIntervalChange={(settings) => dispatch({ type: "intervalChanged", settings })}
                  onGenerate={() => void generate(false)}
                />
                <SegmentList
                  rows={rows}
                  selected={state.selectedSegment}
                  onSelect={selectSegment}
                  onPlay={playSegment}
                  label="Parts"
                  unit="Part"
                  columns="shift"
                  formatStart={(s) => formatMillis(s)}
                  formatLength={(s) => formatMillis(s, { hours: false })}
                  note={null}
                  arrowSelection
                  onStartEdit={editPartStart}
                />
              </section>
            </div>

            <VideoTimeline
              table={table}
              tableProgress={state.tableProgress}
              durationSecs={cutDuration}
              tableError={state.tableError?.message ?? null}
              onCancelTable={closeFile}
              hasAudio={hasAudio}
              peaks={state.peaks}
              peaksError={state.peaksError?.message ?? null}
              origin={origin}
              clock={clock}
              videoRef={videoRef}
              audioRef={audioRef}
              markers={markers}
              markersRevision={state.markersRevision}
              selectedMarkerId={state.selectedMarkerId}
              ghosts={ghosts}
              highlight={highlight}
              playhead={playhead}
              frame={frame}
              playing={playing}
              canPlay={canPlay}
              zoom={zoom}
              handleRef={waveform}
              thumbnails={thumbnails}
              onTime={movePlayhead}
              onPlayingChange={setPlaying}
              onDrag={setScrubbing}
              onSeek={seekMedia}
              onSeekFrame={seekFrame}
              onStep={step}
              onPlayPause={playPause}
              onAddMarker={addMarkerAtPlayhead}
              onMarkerMoved={moveMarkerTo}
              onMarkerSelected={(id) => dispatch({ type: "markerSelected", id })}
              onMarkerStep={moveMarkerBy}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onZoomFit={zoomFit}
            />

            <div className="grid shrink-0 grid-cols-[260px_1fr] gap-3 min-[1100px]:grid-cols-[2fr_3fr]">
              <div className="rounded-lg border border-border bg-card p-3">
                <CutModePanel
                  cutMode={cutMode}
                  onCutModeChange={(m) => dispatch({ type: "cutModeChanged", mode: m })}
                  container={info.container}
                  videoCodec={info.video?.codec ?? ""}
                  shifts={rows.map((r) => r.shiftSecs ?? 0)}
                  encoders={state.encoders}
                  waitsForEncoders={waitsForEncoders}
                  needsChoice={state.plan?.needsChoice ?? null}
                  reencode={state.plan?.reencode ?? null}
                  fallback={state.fallback}
                  onFallbackChoice={(choice) =>
                    choice === "webm"
                      ? dispatch({ type: "fallbackChosen", fallback: "webm" })
                      : dispatch({ type: "cutModeChanged", mode: "lossless" })
                  }
                />
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <OutputSettings
                  heading={false}
                  tokens={TOKENS}
                  folder={state.folder}
                  template={state.template}
                  templateError={templateError}
                  sourceClash={sourceClash}
                  fileNames={rows.map((r) => r.fileName).filter((n): n is string => n !== null)}
                  segmentCount={rows.length}
                  blocker={blocker}
                  onChooseFolder={() =>
                    void pickOutputFolder(state.folder ?? undefined).then(
                      (folder) => folder && dispatch({ type: "folderChosen", path: folder }),
                    )
                  }
                  onTemplateChange={(template) => dispatch({ type: "templateChanged", template })}
                  onSplit={() => void split([])}
                />
              </div>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        confirm={state.confirm}
        fileName={fileName}
        onCancel={() => dispatch({ type: "confirmDismissed" })}
        onConfirm={() => {
          const confirm = stateRef.current.confirm;
          if (!confirm) return;
          if (confirm.kind === "replace-file") {
            dispatch({ type: "confirmDismissed" });
            void load(confirm.path);
          } else if (confirm.source === "silence") {
            void detect(true);
          } else {
            void generate(true);
          }
        }}
      />
      {state.run.kind === "conflicts" && (
        <ConflictDialog
          names={state.run.names}
          folder={state.folder ?? ""}
          onBack={() => dispatch({ type: "runDismissed" })}
          onReplace={() => {
            const run = stateRef.current.run;
            if (run.kind === "conflicts") void split(run.names);
          }}
        />
      )}
      {state.run.kind === "running" && (
        <ProgressDialog
          sourceName={fileName}
          progress={state.run.progress}
          cancelling={state.run.cancelling}
          onCancel={cancelSplit}
          describe={describeProgress}
        />
      )}
      {state.run.kind === "finished" && (
        <ResultDialog
          result={state.run.result}
          messages={splitMessage}
          onClose={() => dispatch({ type: "runDismissed" })}
          onOpenFolder={() => {
            const run = stateRef.current.run;
            if (run.kind === "finished" && run.result.written[0])
              void revealInFolder(run.result.written[0]);
          }}
        />
      )}
    </>
  );
}
