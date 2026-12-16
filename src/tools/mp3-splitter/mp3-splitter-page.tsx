import { CircleX, FileAudio, TriangleAlert, Upload } from "lucide-react";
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
import { baseName, formatChannels, formatClock, formatSampleRate } from "@/lib/format";
import {
  buildSplitPlan,
  cancelJob,
  computePeaks,
  detectSilence,
  executeSplit,
  generateMarkers,
  newJobId,
  onFileDrop,
  pickMp3File,
  pickOutputFolder,
  probeAudio,
  revealInFolder,
  toAppError,
  type AudioInfo,
} from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { messageFor } from "../shared/error-messages";
import { ModePanel } from "../shared/mode-panel";
import { OutputSettings } from "../shared/output-settings";
import { SegmentList, type SegmentRow } from "../shared/segment-list";
import {
  ConfirmDialog,
  ConflictDialog,
  ProgressDialog,
  ResultDialog,
} from "../shared/split-dialogs";
import {
  frameAt,
  initialState,
  markerSecs,
  reducer,
  secsAt,
  splitBlocker,
} from "./splitter-reducer";
import { maxZoom, peakCountFor, type WaveformHandle } from "../shared/waveform-adapter";
import { WaveformEditor } from "./waveform-editor";

const PLAN_DEBOUNCE_MS = 250;

function fileDetails(info: AudioInfo): string {
  return [
    formatClock(info.durationSecs, { centiseconds: false }),
    formatSampleRate(info.sampleRate),
    info.bitrateKbps ? `${info.bitrateKbps} kb/s` : null,
    formatChannels(info.channelLayout),
    [info.tags.artist, info.tags.album].filter(Boolean).join(" — ") || null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Shortcuts never fire while focus is in a field or on a control that uses the same keys. */
function isInteractive(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName) ||
    /^(tab|slider|option|radio|row)$/.test(target.getAttribute("role") ?? "")
  );
}

export function Mp3SplitterPage() {
  const [state, dispatch] = useReducer(reducer, initialState);
  // The latest state for event handlers and async callbacks, updated after each commit.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  });
  const waveform = useRef<WaveformHandle | null>(null);
  const sessions = useRef(0);
  const planRequests = useRef(0);
  const peaksJob = useRef<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [dragging, setDragging] = useState(false);
  const { info } = state;

  // ----- opening files ---------------------------------------------------------------------

  const load = useCallback(async (path: string) => {
    const session = ++sessions.current;
    dispatch({ type: "fileLoading", session, path });
    if (peaksJob.current) void cancelJob(peaksJob.current).catch(() => {});
    let probed: AudioInfo;
    try {
      probed = await probeAudio(path);
    } catch (error) {
      dispatch({ type: "fileFailed", session, error: toAppError(error) });
      return;
    }
    dispatch({ type: "fileLoaded", session, info: probed });
    setPlayhead(0);
    setPlaying(false);
    setZoom(0);
    const jobId = newJobId("peaks");
    peaksJob.current = jobId;
    try {
      const peaks = await computePeaks(jobId, path, peakCountFor(probed.durationSecs));
      dispatch({ type: "peaksLoaded", session, peaks });
    } catch (error) {
      const appError = toAppError(error);
      if (appError.code !== "cancelled")
        dispatch({ type: "peaksFailed", session, error: appError });
    }
  }, []);

  const openPath = useCallback(
    (path: string) => {
      const s = stateRef.current;
      if (s.info && s.markers.length > 0) {
        dispatch({ type: "confirmRequested", confirm: { kind: "replace-file", path } });
      } else {
        void load(path);
      }
    },
    [load],
  );

  const openViaDialog = useCallback(async () => {
    const path = await pickMp3File();
    if (path) openPath(path);
  }, [openPath]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let active = true;
    onFileDrop((event) => {
      if (event.kind === "over") setDragging(true);
      else if (event.kind === "leave") setDragging(false);
      else {
        setDragging(false);
        if (event.paths.length !== 1) {
          dispatch({ type: "notice", text: "Drop one file at a time." });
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

  // ----- markers -------------------------------------------------------------------------

  const addMarkerAtPlayhead = useCallback(() => {
    const s = stateRef.current;
    if (!s.info) return;
    const at = waveform.current?.currentTime() ?? playhead;
    dispatch({ type: "markerAdded", frame: frameAt(s.info, at) });
  }, [playhead]);

  const deleteSelected = useCallback(() => {
    const id = stateRef.current.selectedMarkerId;
    if (id) dispatch({ type: "markerDeleted", id });
  }, []);

  const detect = useCallback(async (confirmed: boolean) => {
    const s = stateRef.current;
    if (!s.info) return;
    if (s.markers.length > 0 && !confirmed) {
      dispatch({
        type: "confirmRequested",
        confirm: { kind: "replace-markers", source: "silence", count: s.markers.length },
      });
      return;
    }
    const current = s.info;
    const jobId = newJobId("silence");
    dispatch({ type: "silenceStarted", jobId });
    try {
      const result = await detectSilence(jobId, current.path, s.silence);
      if (stateRef.current.silenceJobId !== jobId || stateRef.current.info !== current) return;
      dispatch({
        type: "markersReplaced",
        frames: result.markers.map((t) => frameAt(current, t)),
        suggested: true,
      });
      dispatch({ type: "silenceFinished", jobId, error: null });
    } catch (error) {
      const appError = toAppError(error);
      dispatch({
        type: "silenceFinished",
        jobId,
        error: appError.code === "cancelled" ? null : appError,
      });
    }
  }, []);

  const generate = useCallback(async (confirmed: boolean) => {
    const s = stateRef.current;
    if (!s.info) return;
    if (s.markers.length > 0 && !confirmed) {
      dispatch({
        type: "confirmRequested",
        confirm: { kind: "replace-markers", source: "interval", count: s.markers.length },
      });
      return;
    }
    const current = s.info;
    const { kind, minutes, seconds, parts } = s.interval;
    try {
      const times = await generateMarkers(
        current.durationSecs,
        kind === "every"
          ? { kind: "interval", intervalSecs: minutes * 60 + seconds }
          : { kind: "equalParts", parts },
      );
      if (stateRef.current.info !== current) return;
      dispatch({
        type: "markersReplaced",
        frames: times.map((t) => frameAt(current, t)),
        suggested: false,
      });
      dispatch({ type: "intervalFailed", error: null });
    } catch (error) {
      dispatch({ type: "intervalFailed", error: toAppError(error) });
    }
  }, []);

  // ----- plan preview --------------------------------------------------------------------

  const runIdle = state.run.kind === "idle";
  useEffect(() => {
    const s = stateRef.current;
    if (!s.info || !s.folder || s.markers.length === 0) {
      dispatch({ type: "planCleared" });
      return;
    }
    const request = ++planRequests.current;
    dispatch({ type: "planRequested", request });
    const planned = {
      path: s.info.path,
      markers: markerSecs(s),
      template: s.template,
      outputDir: s.folder,
    };
    const timer = setTimeout(() => {
      buildSplitPlan(planned)
        .then((plan) => dispatch({ type: "planLoaded", request, plan }))
        .catch((error: unknown) =>
          dispatch({ type: "planFailed", request, error: toAppError(error) }),
        );
    }, PLAN_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [state.info, state.folder, state.template, state.markersRevision, runIdle]);

  // ----- split ---------------------------------------------------------------------------

  const split = useCallback(async (confirmedOverwrites: string[]) => {
    const s = stateRef.current;
    if (!s.info || !s.folder) return;
    const jobId = newJobId("split");
    dispatch({ type: "runStarted", jobId });
    try {
      const result = await executeSplit(
        jobId,
        {
          path: s.info.path,
          markers: markerSecs(s),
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

  // ----- segments ------------------------------------------------------------------------

  const rows: SegmentRow[] = useMemo(() => {
    if (!info) return [];
    const bounds = [0, ...state.markers.map((m) => m.frame), info.frameCount];
    const names =
      state.plan && state.plan.segments.length === bounds.length - 1 ? state.plan.segments : null;
    return bounds.slice(1).map((end, i) => ({
      index: i + 1,
      startSecs: secsAt(info, bounds[i]),
      endSecs: secsAt(info, end),
      fileName: names ? names[i].fileName : null,
      suggested: i > 0 && state.markers[i - 1].suggested,
    }));
  }, [info, state.markers, state.plan]);

  const selectedRow = rows.find((r) => r.index === state.selectedSegment) ?? null;
  const selectSegment = useCallback(
    (index: number) => {
      dispatch({ type: "segmentSelected", index });
      const row = rows.find((r) => r.index === index);
      if (row) waveform.current?.seek(row.startSecs);
    },
    [rows],
  );
  const playSegment = useCallback(
    (index: number) => {
      const row = rows.find((r) => r.index === index);
      if (row) waveform.current?.playRange(row.startSecs, row.endSecs);
    },
    [rows],
  );

  // ----- zoom and keyboard ---------------------------------------------------------------

  const zoomIn = useCallback(() => {
    if (!info) return;
    setZoom((z) =>
      Math.min(
        maxZoom(info.durationSecs),
        z === 0 ? Math.max(1, 1_000 / info.durationSecs) * 4 : z * 2,
      ),
    );
  }, [info]);
  const zoomOut = useCallback(() => setZoom((z) => (z <= 1 ? 0 : z / 2)), []);
  const zoomFit = useCallback(() => setZoom(0), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const s = stateRef.current;
      const mod = e.ctrlKey || e.metaKey;
      if (s.confirm || s.run.kind !== "idle") return;
      if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void openViaDialog();
        return;
      }
      if (!s.info) return;
      if (mod && (e.key === "=" || e.key === "+")) return void (e.preventDefault(), zoomIn());
      if (mod && e.key === "-") return void (e.preventDefault(), zoomOut());
      if (mod && e.key === "0") return void (e.preventDefault(), zoomFit());
      if (e.key === "Escape" && s.silenceJobId)
        return void cancelJob(s.silenceJobId).catch(() => {});
      if (mod || e.altKey || isInteractive(e.target)) return;
      if (e.key === " ") {
        e.preventDefault();
        waveform.current?.playPause();
      } else if (e.key === "m" || e.key === "M") {
        addMarkerAtPlayhead();
      } else if ((e.key === "Delete" || e.key === "Backspace") && s.selectedMarkerId) {
        e.preventDefault();
        deleteSelected();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && s.selectedMarkerId) {
        e.preventDefault();
        dispatch({
          type: "markerNudged",
          id: s.selectedMarkerId,
          delta: e.key === "ArrowLeft" ? -1 : 1,
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openViaDialog, addMarkerAtPlayhead, deleteSelected, zoomIn, zoomOut, zoomFit]);

  // ----- render --------------------------------------------------------------------------

  const fileMessage = state.fileError ? messageFor(state.fileError) : null;
  const blocker = splitBlocker(state);
  const suggestionCount = state.markers.filter((m) => m.suggested).length;
  const fileName = info ? baseName(info.path) : "";

  return (
    <>
      <PageHeader
        title="MP3 Splitter"
        description="Split an MP3 into parts without re-encoding."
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
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pt-4 pb-6">
        {fileMessage && (
          <Alert role="alert" variant="destructive">
            <CircleX aria-hidden="true" />
            <AlertTitle>{fileMessage.title}</AlertTitle>
            <AlertDescription>{fileMessage.description}</AlertDescription>
          </Alert>
        )}
        {state.notice && (
          <Alert role="alert">
            <TriangleAlert aria-hidden="true" className="text-warning" />
            <AlertTitle>{state.notice}</AlertTitle>
          </Alert>
        )}

        {!info && (
          <button
            type="button"
            aria-label="Open an MP3 file, or drop one here"
            onClick={() => void openViaDialog()}
            className={cn(
              "flex min-h-64 flex-1 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-input text-center",
              dragging && "border-primary bg-accent",
            )}
          >
            <Upload aria-hidden="true" className="size-7 text-muted-foreground" />
            <span className="text-base font-semibold">Drop an MP3 file here</span>
            <span className="text-muted-foreground">or</span>
            <span className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground">
              Open file…
            </span>
            <span className="text-xs text-muted-foreground">One file at a time.</span>
          </button>
        )}

        {state.loadingPath && (
          <p role="status" className="text-muted-foreground">
            Reading {baseName(state.loadingPath)}…
          </p>
        )}

        {info && (
          <>
            <section
              aria-label="File details"
              className={cn(
                "flex shrink-0 items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5",
                dragging && "border-primary",
              )}
            >
              <FileAudio aria-hidden="true" className="size-4" />
              <span className="font-semibold">{fileName}</span>
              <span className="tabular text-muted-foreground">{fileDetails(info)}</span>
              {info.tags.title && <span className="sr-only">Title: {info.tags.title}</span>}
              <span className="ml-auto text-xs text-muted-foreground">
                {info.hasCoverArt ? "Has cover art" : "No cover art"}
              </span>
            </section>

            <WaveformEditor
              info={info}
              peaks={state.peaks}
              peaksError={state.peaksError?.message ?? null}
              markers={state.markers}
              markersRevision={state.markersRevision}
              selectedMarkerId={state.selectedMarkerId}
              highlight={
                selectedRow ? { start: selectedRow.startSecs, end: selectedRow.endSecs } : null
              }
              playhead={playhead}
              playing={playing}
              zoom={zoom}
              handleRef={waveform}
              onTime={setPlayhead}
              onPlayingChange={setPlaying}
              onMarkerMoved={(id, secs) =>
                dispatch({ type: "markerMoved", id, frame: frameAt(info, secs) })
              }
              onMarkerSelected={(id) => dispatch({ type: "markerSelected", id })}
              onAddMarker={addMarkerAtPlayhead}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onZoomFit={zoomFit}
            />

            <div className="grid min-h-80 flex-1 grid-cols-[3fr_2fr] gap-4">
              <section
                aria-label="Markers"
                className="flex min-h-0 flex-col gap-3 rounded-lg border border-border bg-card p-4"
              >
                <ModePanel
                  mode={state.mode}
                  onModeChange={(mode) => dispatch({ type: "modeChanged", mode })}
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
                />
              </section>
              <div className="flex min-h-0 flex-col rounded-lg border border-border bg-card p-4">
                <OutputSettings
                  folder={state.folder}
                  template={state.template}
                  templateError={state.planError}
                  fileNames={rows.map((r) => r.fileName).filter((n): n is string => n !== null)}
                  segmentCount={rows.length}
                  blocker={blocker}
                  onChooseFolder={() =>
                    void pickOutputFolder(state.folder ?? undefined).then(
                      (path) => path && dispatch({ type: "folderChosen", path }),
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
        />
      )}
      {state.run.kind === "finished" && (
        <ResultDialog
          result={state.run.result}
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
