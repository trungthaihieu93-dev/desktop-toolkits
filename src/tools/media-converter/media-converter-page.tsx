// The media converter screen (.design/screens/media-converter.md). State lives in
// converter-reducer.ts; this file runs the commands and lays the screen out.
import { CircleX, Film, Music, TriangleAlert, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { PageHeader } from "@/app/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { baseName, dirName, formatMillis, formatSampleRate } from "@/lib/format";
import {
  cancelJob,
  encoderSupport,
  executeConversion,
  newJobId,
  onFileDrop,
  pickMediaFile,
  pickOutputFolder,
  planConversion,
  probeMedia,
  revealInFolder,
  toAppError,
  type AppError,
  type MediaInfo,
} from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { messageFor, type ErrorMessage } from "../shared/error-messages";
import { codecLabel, containerLabel } from "../shared/media-labels";
import { ConflictDialog } from "../shared/split-dialogs";
import { CodecPicker } from "./codec-picker";
import { ProgressDialog, ResultDialog, writingLine } from "./converter-dialogs";
import {
  convertBlocker,
  currentAudio,
  currentCodec,
  currentFormat,
  currentKind,
  currentResolution,
  currentTarget,
  initialState,
  reducer,
  requestedStem,
  type ConverterState,
  type FileProblem,
} from "./converter-reducer";
import {
  formatKey,
  formatRows,
  formatTitle,
  outputContainer,
  QUALITIES,
  remuxCandidates,
  remuxKind,
  remuxNote,
  RESOLUTIONS,
  resolutionAllowed,
  resolutionHelp,
  type FormatChoice,
  type OsCodec,
  type OutputKind,
  type RemuxOffer,
} from "./format-options";
import { LosslessBadge, OptionGroup } from "./option-group";

const PLAN_DEBOUNCE_MS = 250;
const SOURCE_NAME_ERROR =
  "This is the source file, which is never overwritten. Choose another name or folder.";
const WEBM: FormatChoice = { kind: "video", format: "webm" };

/** Title, next step and severity of a file that could not be opened. */
function fileProblemMessage(problem: FileProblem): ErrorMessage & { warning: boolean } {
  const name = baseName(problem.path);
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
        title: "Can't read this file",
        description: `“${name}” is not a media file. Nothing else changed. Choose a different file.`,
        warning: false,
      };
    case "engineUnavailable":
      return {
        title: "Video engine unavailable",
        description: `The video engine bundled with Desktop Toolkits could not be started${error.detail ? ` (${error.detail})` : ""}. Reinstall the app to restore it.`,
        warning: true,
      };
    case "engineDependencyMissing":
      return { ...messageFor(error), title: "Video engine unavailable", warning: true };
    default:
      return { ...messageFor(error), warning: false };
  }
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** The file bar's details: container, duration, each stream, tags and cover art. */
export function fileDetails(info: MediaInfo): string {
  const video = info.video;
  const audio = info.audio.map((a) =>
    [
      codecLabel(a.codec),
      !video && a.sampleRate ? formatSampleRate(a.sampleRate) : null,
      a.channelLayout,
    ]
      .filter(Boolean)
      .join(", "),
  );
  const tagged = Boolean(info.tags.title || info.tags.artist || info.tags.album);
  return [
    containerLabel(info.container),
    info.durationSecs !== null ? formatMillis(info.durationSecs) : null,
    video ? `${codecLabel(video.codec)}, ${video.width} × ${video.height}` : null,
    ...audio,
    info.otherStreamCount > 0
      ? plural(info.otherStreamCount, "other stream", "other streams")
      : null,
    !video && tagged ? "Tags" : null,
    info.hasCoverArt ? "Cover art" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const stripExtension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};

/** Whether the encoder check is running or has a settled answer, which Rust keeps for the
 *  session; otherwise a newly opened video checks again. */
function encodersKnown(state: ConverterState): boolean {
  const e = state.encoders;
  return (
    e.kind === "checking" ||
    (e.kind === "checked" &&
      e.support.h264.state !== "unknown" &&
      e.support.hevc.state !== "unknown")
  );
}

export function MediaConverterPage() {
  const [state, dispatch] = useReducer(reducer, initialState);
  // The latest state for event handlers and async callbacks, updated after each commit.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  });
  const sessions = useRef(0);
  const planRequests = useRef(0);
  const encoderRequests = useRef(0);
  const [dropping, setDropping] = useState(false);
  const id = useId();
  const { info } = state;

  // ----- encoders ------------------------------------------------------------------------

  const checkEncoders = useCallback((recheck: boolean) => {
    const request = ++encoderRequests.current;
    dispatch({ type: "encodersChecking", request });
    encoderSupport(recheck)
      .then((support) => dispatch({ type: "encodersChecked", request, support }))
      .catch((error: unknown) =>
        dispatch({ type: "encodersFailed", request, error: toAppError(error) }),
      );
  }, []);

  // Whether each available operating-system encoder suits this file: Rust's plan says so.
  const { encoders, session, encoderRequest } = state;
  useEffect(() => {
    if (!info?.video || encoders.kind !== "checked") return;
    const outputDir = dirName(info.path);
    for (const codec of ["h264", "hevc"] as OsCodec[]) {
      if (encoders.support[codec].state !== "available") continue;
      planConversion({
        path: info.path,
        target: {
          kind: "video",
          format: "mkv",
          codec,
          resolution: "source",
          quality: "balanced",
          audio: null,
        },
        outputDir,
        fileStem: "",
      })
        .then((plan) =>
          plan.unavailable
            ? ({ kind: "unsuitable", reason: plan.unavailable } as const)
            : ({ kind: "fits" } as const),
        )
        // A plan that fails for another reason (a moved file) says so on the conversion's own
        // plan; the encoder is not to blame.
        .catch(() => ({ kind: "fits" }) as const)
        .then((fit) =>
          dispatch({ type: "fitChecked", session, request: encoderRequest, codec, fit }),
        );
    }
  }, [info, encoders, session, encoderRequest]);

  // ----- opening files -------------------------------------------------------------------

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
          problem: { error: toAppError(error), path: filePath },
        });
        return;
      }
      if (sessions.current !== session) return;
      dispatch({ type: "fileLoaded", session, info: probed });

      // Which remuxes fit: Rust plans each candidate and refuses the ones that do not.
      const outputDir = dirName(probed.path);
      void Promise.all(
        remuxCandidates(probed).map((container) =>
          planConversion({
            path: probed.path,
            target: { kind: "remux", container },
            outputDir,
            fileStem: "",
          })
            .then((plan): RemuxOffer => ({ container, leftOut: plan.leftOut }))
            .catch(() => null),
        ),
      ).then((offers) =>
        dispatch({
          type: "remuxChecked",
          session,
          offers: offers.filter((o): o is RemuxOffer => o !== null),
        }),
      );

      if (probed.video && !encodersKnown(stateRef.current)) checkEncoders(false);
    },
    [checkEncoders],
  );

  const openViaDialog = useCallback(async () => {
    const picked = await pickMediaFile();
    if (picked) void load(picked);
  }, [load]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let active = true;
    onFileDrop((event) => {
      if (event.kind === "over") setDropping(true);
      else if (event.kind === "leave") setDropping(false);
      else {
        setDropping(false);
        if (stateRef.current.run.kind !== "idle") return;
        if (event.paths.length !== 1) {
          dispatch({
            type: "notice",
            notice: {
              title: "Drop one file at a time",
              description: "The media converter opens one file at a time. Nothing was opened.",
            },
          });
        } else {
          void load(event.paths[0]);
        }
      }
    })
      .then((stop) => (active ? (unsubscribe = stop) : stop()))
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [load]);

  // Ctrl+O (⌘O) opens a file, except while typing or while a dialog is open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "o") {
        return;
      }
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      ) {
        return;
      }
      if (stateRef.current.run.kind !== "idle") return;
      e.preventDefault();
      void openViaDialog();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openViaDialog]);

  // ----- plan ----------------------------------------------------------------------------

  const target = currentTarget(state);
  const targetKey = target ? JSON.stringify(target) : null;
  const stem = requestedStem(state);
  const runIdle = state.run.kind === "idle";

  // Names the output and checks the request against the file, debounced while typing.
  useEffect(() => {
    const s = stateRef.current;
    const planned = currentTarget(s);
    if (!s.info || !s.folder || !planned || s.run.kind !== "idle") return;
    const request = ++planRequests.current;
    dispatch({ type: "planRequested", request });
    const ask = {
      path: s.info.path,
      target: planned,
      outputDir: s.folder,
      fileStem: requestedStem(s),
    };
    const timer = setTimeout(() => {
      planConversion(ask)
        .then((plan) => dispatch({ type: "planLoaded", request, plan }))
        .catch((error: unknown) =>
          dispatch({ type: "planFailed", request, error: toAppError(error) }),
        );
    }, PLAN_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [targetKey, info, state.folder, stem, runIdle]);

  // ----- convert -------------------------------------------------------------------------

  const convert = useCallback(async (confirmedOverwrite: string | null) => {
    const s = stateRef.current;
    const planned = currentTarget(s);
    if (!s.info || !s.folder || !planned || !s.plan) return;
    if (confirmedOverwrite === null) {
      if (convertBlocker(s) !== null) return;
      // The output exists: ask before anything runs.
      if (s.plan.conflict) {
        dispatch({ type: "runConfirm", name: s.plan.fileName });
        return;
      }
    }
    const plan = s.plan;
    const jobId = newJobId("convert");
    dispatch({ type: "runStarted", jobId, plan });
    try {
      const result = await executeConversion(
        jobId,
        {
          path: s.info.path,
          target: planned,
          outputDir: s.folder,
          fileStem: requestedStem(s),
          confirmedOverwrite,
        },
        (fraction) => dispatch({ type: "runProgress", jobId, fraction }),
      );
      if (result.status === "conflict") {
        dispatch({ type: "runConfirm", name: result.conflict ?? plan.fileName });
      } else {
        dispatch({ type: "runFinished", jobId, result });
      }
    } catch (error) {
      dispatch({
        type: "runFinished",
        jobId,
        result: {
          status: "failed",
          output: null,
          sizeBytes: null,
          durationSecs: null,
          conflict: null,
          error: toAppError(error),
        },
      });
    }
  }, []);

  const cancelConversion = useCallback(() => {
    const run = stateRef.current.run;
    if (run.kind !== "running") return;
    dispatch({ type: "runCancelling" });
    void cancelJob(run.jobId).catch(() => {});
  }, []);

  const useWebm = useCallback(() => {
    dispatch({ type: "formatChosen", choice: WEBM });
    dispatch({ type: "runDismissed" });
  }, []);

  // ----- render --------------------------------------------------------------------------

  const fileName = info ? baseName(info.path) : "";
  const problem = state.fileProblem ? fileProblemMessage(state.fileProblem) : null;
  const kind = currentKind(state);
  const format = currentFormat(state);
  const blocker = convertBlocker(state);
  const planError = state.planError;
  const nameIsSource = planError?.code === "wouldOverwriteSource";
  const folderError = planError?.code === "folderNotWritable" ? planError : null;
  const otherPlanError: AppError | null =
    planError && !nameIsSource && !folderError ? planError : null;
  const planStem = state.plan
    ? stripExtension(state.plan.fileName)
    : info
      ? stripExtension(fileName)
      : "";
  const extension = format ? `.${outputContainer(format)}` : "";
  const ids = {
    noVideo: `${id}-no-video`,
    resolution: `${id}-resolution-help`,
    extension: `${id}-extension`,
    nameError: `${id}-name-error`,
    blocker: `${id}-blocker`,
  };

  return (
    <>
      <PageHeader
        title="Media Converter"
        description="Convert video and audio between formats."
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
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 pt-4 pb-6">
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
            <AlertDescription>{state.notice.description}</AlertDescription>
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
        {otherPlanError && (
          <Alert role="alert" variant="destructive">
            <CircleX aria-hidden="true" />
            <AlertTitle>{messageFor(otherPlanError).title}</AlertTitle>
            <AlertDescription>{messageFor(otherPlanError).description}</AlertDescription>
          </Alert>
        )}

        {!info && (
          <button
            type="button"
            aria-label="Open a media file, or drop one here"
            onClick={() => void openViaDialog()}
            className={cn(
              "flex min-h-64 flex-1 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-input text-center",
              dropping && "border-primary bg-accent",
            )}
          >
            <Upload aria-hidden="true" className="size-7 text-muted-foreground" />
            <span className="text-base font-semibold">Drop a video or audio file here</span>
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

        {info && format && (
          <>
            <section
              aria-label="File details"
              className={cn(
                "flex shrink-0 items-center gap-3 overflow-hidden rounded-lg border border-border bg-card px-3.5 py-2.5 whitespace-nowrap",
                dropping && "border-primary",
              )}
            >
              {info.video ? (
                <Film aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <Music aria-hidden="true" className="size-4 shrink-0" />
              )}
              <span className="font-semibold">{fileName}</span>
              <span className="tabular truncate text-muted-foreground">{fileDetails(info)}</span>
              {info.tags.title && <span className="sr-only">Title: {info.tags.title}</span>}
            </section>

            <div className="grid min-h-0 flex-1 grid-cols-2 gap-3">
              <FormatPanel
                state={state}
                kind={kind}
                format={format}
                noVideoId={ids.noVideo}
                onKind={(k) => dispatch({ type: "kindChosen", kind: k })}
                onFormat={(choice) => dispatch({ type: "formatChosen", choice })}
              />
              <SettingsPanel
                state={state}
                format={format}
                resolutionHelpId={ids.resolution}
                onCheckAgain={() => checkEncoders(true)}
                onUseWebm={() => dispatch({ type: "formatChosen", choice: WEBM })}
                dispatch={dispatch}
              />
            </div>

            <section aria-label="Output file" className="flex shrink-0 items-start gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor={`${id}-folder`}>Folder</Label>
                <div className="flex gap-2">
                  <Input
                    id={`${id}-folder`}
                    readOnly
                    value={state.folder ?? ""}
                    aria-label="Output folder"
                  />
                  <Button
                    variant="outline"
                    onClick={() =>
                      void pickOutputFolder(state.folder ?? undefined).then(
                        (folder) => folder && dispatch({ type: "folderChosen", path: folder }),
                      )
                    }
                  >
                    Change…
                  </Button>
                </div>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor={`${id}-name`}>File name</Label>
                <div className="flex">
                  <Input
                    id={`${id}-name`}
                    className="rounded-r-none"
                    value={state.stemEdited ? state.stem : planStem}
                    placeholder={planStem}
                    aria-invalid={nameIsSource || undefined}
                    aria-describedby={cn(ids.extension, nameIsSource && ids.nameError)}
                    onChange={(e) => dispatch({ type: "stemChanged", stem: e.target.value })}
                  />
                  <span
                    id={ids.extension}
                    className={cn(
                      "inline-flex items-center rounded-r-md border border-l-0 border-input bg-muted px-2.5 text-[13px] text-muted-foreground",
                      nameIsSource && "border-destructive",
                    )}
                  >
                    {extension}
                  </span>
                </div>
                {nameIsSource && (
                  <p id={ids.nameError} role="alert" className="text-xs text-destructive">
                    {SOURCE_NAME_ERROR}
                  </p>
                )}
              </div>
              <div className="flex max-w-60 flex-col items-end gap-1 pt-[22px]">
                <Button
                  disabled={blocker !== null}
                  aria-describedby={
                    blocker === null ? undefined : nameIsSource ? ids.nameError : ids.blocker
                  }
                  onClick={() => void convert(null)}
                >
                  Convert
                </Button>
                {blocker !== null && !nameIsSource && (
                  <span id={ids.blocker} className="text-right text-xs text-muted-foreground">
                    {blocker}
                  </span>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {state.run.kind === "confirm" && (
        <ConflictDialog
          single
          names={[state.run.name]}
          folder={state.folder ?? ""}
          onBack={() => dispatch({ type: "runDismissed" })}
          onReplace={() => {
            const run = stateRef.current.run;
            if (run.kind === "confirm") void convert(run.name);
          }}
        />
      )}
      {state.run.kind === "running" && (
        <ProgressDialog
          sourceName={fileName}
          line={writingLine(state.run.plan, info?.video?.height ?? null)}
          fraction={state.run.fraction}
          cancelling={state.run.cancelling}
          onCancel={cancelConversion}
        />
      )}
      {state.run.kind === "finished" && (
        <ResultDialog
          result={state.run.result}
          plan={state.run.plan}
          folder={state.folder ?? ""}
          sourceName={fileName}
          onClose={() => dispatch({ type: "runDismissed" })}
          onUseWebm={useWebm}
          onShowInFolder={() => {
            const run = stateRef.current.run;
            if (run.kind === "finished" && run.result.output) {
              void revealInFolder(run.result.output).catch(() => {});
            }
          }}
        />
      )}
    </>
  );
}

// ----- panels ----------------------------------------------------------------------------

const PANEL =
  "flex min-h-0 flex-col gap-4 overflow-auto rounded-lg border border-border bg-card p-3";

function FormatPanel({
  state,
  kind,
  format,
  noVideoId,
  onKind,
  onFormat,
}: {
  state: ConverterState;
  kind: OutputKind;
  format: FormatChoice;
  noVideoId: string;
  onKind: (kind: OutputKind) => void;
  onFormat: (choice: FormatChoice) => void;
}) {
  const info = state.info;
  if (!info) return null;
  const hasVideo = info.video !== null;
  const rows = formatRows(info, kind, state.remux);
  const checkingRemux = state.remux === null && kind === remuxKind(info);
  return (
    <section aria-label="Format" className={PANEL}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Output</h2>
          <OptionGroup<OutputKind>
            label="Output"
            variant="segmented"
            value={kind}
            onChange={onKind}
            options={[
              {
                value: "video",
                key: "video",
                title: "Video",
                status: hasVideo ? "available" : "unavailable",
                describedBy: hasVideo ? undefined : noVideoId,
              },
              { value: "audio", key: "audio", title: "Audio only" },
            ]}
          />
        </div>
        {!hasVideo && (
          <p id={noVideoId} className="text-xs text-muted-foreground">
            This file has no video, so only audio formats are offered.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[13px] font-medium">Format</h3>
          {checkingRemux && (
            <span role="status" className="text-xs text-muted-foreground">
              Checking for a lossless remux…
            </span>
          )}
        </div>
        <OptionGroup<string>
          label="Format"
          value={formatKey(format)}
          onChange={(key) => {
            const row = rows.find((r) => formatKey(r.choice) === key);
            if (row) onFormat(row.choice);
          }}
          options={rows.map((row) => ({
            value: formatKey(row.choice),
            key: formatKey(row.choice),
            title: row.lossless ? (
              <>
                {row.title} <LosslessBadge />
              </>
            ) : (
              row.title
            ),
            description: row.caption,
          }))}
        />
      </div>
    </section>
  );
}

function SettingsPanel({
  state,
  format,
  resolutionHelpId,
  onCheckAgain,
  onUseWebm,
  dispatch,
}: {
  state: ConverterState;
  format: FormatChoice;
  resolutionHelpId: string;
  onCheckAgain: () => void;
  onUseWebm: () => void;
  dispatch: (action: Parameters<typeof reducer>[1]) => void;
}) {
  const qualityName = useId();
  const info = state.info;
  if (!info) return null;

  if (format.kind === "remux") {
    const offer = state.remux?.find((o) => o.container === format.container);
    return (
      <section aria-label="Settings" className={PANEL}>
        {offer && (
          <p className="text-[13px]">
            <strong>{formatTitle(format)}</strong> {remuxNote(info, offer)}
          </p>
        )}
      </section>
    );
  }

  const quality = (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-medium">Quality</legend>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1">
        {QUALITIES.map((q) => (
          <QualityOption
            key={q.value}
            name={qualityName}
            label={q.label}
            caption={q.caption}
            checked={state.quality === q.value}
            onChoose={() => dispatch({ type: "qualityChosen", quality: q.value })}
          />
        ))}
      </div>
    </fieldset>
  );

  if (format.kind === "audio") {
    return (
      <section aria-label="Settings" className={PANEL}>
        {format.format === "wav" ? (
          <p className="text-[13px]">WAV is uncompressed; there is no quality setting.</p>
        ) : (
          <>
            {format.format === "flac" && (
              <p className="text-xs text-muted-foreground">
                FLAC is lossless at every level; the level changes only file size and encoding
                speed.
              </p>
            )}
            {quality}
          </>
        )}
      </section>
    );
  }

  const height = info.video?.height ?? 0;
  const resolution = currentResolution(state);
  return (
    <section aria-label="Settings" className={PANEL}>
      <CodecPicker
        format={format.format}
        encoders={state.encoders}
        fits={state.fits}
        codec={currentCodec(state)}
        onCodecChange={(codec) => dispatch({ type: "codecChosen", codec })}
        onCheckAgain={onCheckAgain}
        onUseWebm={onUseWebm}
        audio={info.audio.length > 0 ? currentAudio(state) : null}
        onAudioChange={(codec) => dispatch({ type: "audioChosen", codec })}
      />
      <div className="flex flex-col gap-1.5">
        <h3 className="text-[13px] font-medium">Resolution</h3>
        <OptionGroup
          label="Resolution"
          variant="segmented"
          value={resolution}
          onChange={(r) => dispatch({ type: "resolutionChosen", resolution: r })}
          options={RESOLUTIONS.map((r) => {
            const allowed = resolutionAllowed(r.value, height);
            return {
              value: r.value,
              key: r.value,
              title: r.label,
              status: allowed ? "available" : "unavailable",
              describedBy: allowed ? undefined : resolutionHelpId,
            };
          })}
        />
        <p id={resolutionHelpId} className="text-xs text-muted-foreground">
          {resolutionHelp(height)}
        </p>
      </div>
      {quality}
    </section>
  );
}

function QualityOption({
  name,
  label,
  caption,
  checked,
  onChoose,
}: {
  name: string;
  label: string;
  caption: string;
  checked: boolean;
  onChoose: () => void;
}) {
  const id = useId();
  return (
    <>
      <label className="flex min-h-6 items-center gap-2 text-[13px] font-medium">
        <input
          type="radio"
          name={name}
          checked={checked}
          aria-describedby={`${id}-caption`}
          onChange={onChoose}
          className="accent-primary"
        />
        {label}
      </label>
      <span id={`${id}-caption`} className="text-xs text-muted-foreground">
        {caption}
      </span>
    </>
  );
}
