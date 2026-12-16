import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  MediaInfo,
  PreviewCopy,
  SplitProgress,
  SplitResult,
  VideoPlanRequest,
  VideoPlanView,
} from "@/lib/ipc";
import type { FileDropEvent } from "@/lib/ipc/system";
import { mockTauri } from "@/test/tauri";
import type {
  MediaWaveformHandle,
  WaveformCallbacks,
  WaveformSource,
} from "../shared/waveform-adapter";
import { THUMBNAIL } from "./timeline-overlays";
import { VideoSplitterPage } from "./video-splitter-page";

// ----- test doubles ------------------------------------------------------------------------

const waveform = vi.hoisted(() => ({
  callbacks: null as WaveformCallbacks | null,
  source: null as WaveformSource | null,
  handle: null as unknown as MediaWaveformHandle,
}));

vi.mock("../shared/waveform-adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/waveform-adapter")>();
  return {
    ...actual,
    createWaveform: vi.fn(
      (_container: HTMLElement, source: WaveformSource, callbacks: WaveformCallbacks) => {
        waveform.callbacks = callbacks;
        waveform.source = source;
        waveform.handle = {
          setMarkers: vi.fn(),
          highlight: vi.fn(),
          playPause: vi.fn(),
          playRange: vi.fn(),
          // Like wavesurfer, a seek reports the new time.
          seek: vi.fn((t: number) => callbacks.onTime(t)),
          zoom: vi.fn(),
          currentTime: () => 0,
          setMedia: vi.fn(),
          destroy: vi.fn(),
        };
        return waveform.handle;
      },
    ),
  };
});

const drops = vi.hoisted(() => ({ handler: null as ((e: FileDropEvent) => void) | null }));

vi.mock("@/lib/ipc/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ipc/system")>();
  return {
    ...actual,
    mediaUrl: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
    onFileDrop: (handler: (e: FileDropEvent) => void) => {
      drops.handler = handler;
      return Promise.resolve(() => {});
    },
  };
});

function describeArg(arg: unknown): string {
  if (Array.isArray(arg)) return `[${arg.join(",")}]`;
  return typeof arg === "object" ? "obj" : String(arg);
}

/** What canvases drew, per canvas. */
const drawn = new Map<HTMLCanvasElement, string[]>();
const media = { videoWidth: 0 };

beforeEach(() => {
  waveform.callbacks = null;
  waveform.source = null;
  drops.handler = null;
  media.videoWidth = 0;
  drawn.clear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const calls: string[] = [];
    drawn.set(this, calls);
    return new Proxy(
      {},
      {
        get:
          (_target, prop) =>
          (...args: unknown[]) =>
            calls.push(`${String(prop)}(${args.map(describeArg).join(",")})`),
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(() => Promise.resolve({ width: 640, height: 360, close: vi.fn() })),
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
    configurable: true,
    get: () => media.videoWidth,
  });
});

afterEach(() => {
  // Unmount while the canvas and media doubles are still in place.
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLVideoElement.prototype as { requestVideoFrameCallback?: unknown })
    .requestVideoFrameCallback;
});

// ----- fixtures ----------------------------------------------------------------------------

const FPS = 25;

/** Frame times at 25 fps from `start`, a keyframe every 2 s. */
function frames(seconds: number, start = 0) {
  const count = Math.round(seconds * FPS);
  const times = Array.from({ length: count }, (_, i) => start + i / FPS);
  const keyframes = Array.from({ length: Math.ceil(count / 50) }, (_, i) => i * 50);
  return { times, keyframes };
}

/** The frame table's bytes, laid out as `frame_table` returns them. */
function tableBytes({ times, keyframes }: { times: number[]; keyframes: number[] }): ArrayBuffer {
  const bytes = new ArrayBuffer(8 + times.length * 8 + keyframes.length * 4);
  const view = new DataView(bytes);
  view.setUint32(0, times.length, true);
  view.setUint32(4, keyframes.length, true);
  times.forEach((t, i) => view.setFloat64(8 + i * 8, t, true));
  keyframes.forEach((k, i) => view.setUint32(8 + times.length * 8 + i * 4, k, true));
  return bytes;
}

const talk: MediaInfo = {
  path: "D:\\Videos\\Talks\\talk.mkv",
  container: "mkv",
  demuxer: "matroska",
  durationSecs: 1_800,
  bitrateKbps: 4_000,
  video: {
    index: 0,
    codec: "h264",
    profile: "High",
    width: 1920,
    height: 1080,
    pixelFormat: "yuv420p",
    bitDepth: 8,
    frameRate: 25,
  },
  audio: [{ index: 1, codec: "aac", sampleRate: 48_000, channelLayout: "stereo" }],
  otherStreamCount: 0,
  tags: { title: null, artist: null, album: null },
  hasCoverArt: false,
  coverArtStream: null,
};

const TALK_FRAMES = frames(1_800);
const t = (frame: number) => TALK_FRAMES.times[frame];

function planFor(request: VideoPlanRequest, extra: Partial<VideoPlanView> = {}): VideoPlanView {
  const ext = extra.outputContainer ?? "mkv";
  const starts = [0, ...request.markers];
  return {
    mode: request.mode,
    outputContainer: "mkv",
    reencode: null,
    needsChoice: null,
    segments: starts.map((start, i) => ({
      index: i + 1,
      startFrame: start,
      endFrame: starts[i + 1] ?? TALK_FRAMES.times.length,
      startSecs: start / FPS,
      endSecs: (starts[i + 1] ?? TALK_FRAMES.times.length) / FPS,
      shiftSecs: 0,
      keyframeGapSecs: 2,
      fileName: `talk - ${String(i + 1).padStart(2, "0")}.${ext}`,
    })),
    conflicts: [],
    ...extra,
  };
}

type Handlers = Parameters<typeof mockTauri>[0];

function setup(extra: Handlers = {}, { info = talk, table = TALK_FRAMES } = {}) {
  const calls = mockTauri({
    "plugin:dialog|open": () => info.path,
    probe_media: () => info,
    frame_table: () => tableBytes(table),
    compute_peaks: () => ({ peaks: [0.2, 0.8, 0.4], secondsPerPeak: 600, startSecs: 0 }),
    build_video_split_plan: (args) => planFor(args.request as VideoPlanRequest),
    frame_jpeg: () => Uint8Array.of(0xff, 0xd8, 0xff).buffer,
    cancel_job: () => null,
    discard_preview_copy: () => null,
    ...extra,
  });
  const user = userEvent.setup();
  const view = render(<VideoSplitterPage />);
  return { calls, user, view };
}

const video = () => document.querySelector("video") as HTMLVideoElement;

/** The preview shows a picture. */
async function videoPlays() {
  media.videoWidth = 1920;
  await act(async () => {
    video().dispatchEvent(new Event("loadeddata"));
  });
}

/** The preview cannot decode the file. */
async function videoFails() {
  await act(async () => {
    video().dispatchEvent(new Event("error"));
  });
}

/** The waveform reports what is in view, as it does after drawing. */
function showSpan(start: number, end: number, width = 900) {
  act(() => waveform.callbacks?.onView?.({ start, end, width }));
}

async function open(user: ReturnType<typeof userEvent.setup>, { plays = true } = {}) {
  await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
  await screen.findByRole("region", { name: "File details" });
  await screen.findByRole("slider", { name: "Playhead" });
  if (plays) await videoPlays();
  else await videoFails();
  await waitFor(() => expect(waveform.callbacks).not.toBeNull());
  showSpan(0, 1_800);
}

/** Moves the playhead to `frame`, as playing or clicking does. */
function playheadAt(frame: number) {
  act(() => waveform.callbacks?.onTime(t(frame) + 0.02));
}

async function addMarkerAt(user: ReturnType<typeof userEvent.setup>, frame: number) {
  playheadAt(frame);
  (document.activeElement as HTMLElement | null)?.blur();
  await user.keyboard("m");
}

const readout = () => screen.getByRole("status", { name: /^Position / });
const splitButton = () => screen.getByRole("button", { name: /^Split into/ });
const partsTable = () => screen.getByRole("table", { name: "Parts" });
const planRequests = (calls: ReturnType<typeof setup>["calls"]) =>
  calls
    .filter((c) => c.cmd === "build_video_split_plan")
    .map((c) => c.args.request as VideoPlanRequest);

/** Moves focus with Tab until the element has it. */
async function tabTo(user: ReturnType<typeof userEvent.setup>, target: HTMLElement) {
  for (let i = 0; i < 80 && document.activeElement !== target; i++) await user.tab();
  expect(document.activeElement).toBe(target);
}

// ----- opening files -----------------------------------------------------------------------

describe("Video splitter: opening files", () => {
  it("opens a file chosen in the dialog and shows its preview, timeline and details", async () => {
    const { calls, user } = setup();
    await open(user);

    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("talk.mkv");
    expect(screen.getByRole("img", { name: "Video preview at 0:00:00.000" })).toBeInTheDocument();
    expect(video().getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent(talk.path)}`);
    expect(screen.getByRole("slider", { name: "Playhead" })).toHaveAttribute(
      "aria-valuetext",
      "0:00:00.000 of 0:30:00.000",
    );
    expect(waveform.source?.media).toBe(video());
    expect(calls.find((c) => c.cmd === "compute_peaks")?.args).toMatchObject({
      path: talk.path,
      audioStream: 0,
    });
    expect(within(partsTable()).getAllByRole("row")).toHaveLength(2);
    expect(splitButton()).toBeDisabled();
    expect(screen.getByText("Add at least one marker.")).toBeInTheDocument();
  });

  it("opens a single dropped file", async () => {
    const { calls } = setup();
    await waitFor(() => expect(drops.handler).not.toBeNull());
    act(() => drops.handler?.({ kind: "drop", paths: [talk.path] }));
    expect(await screen.findByRole("region", { name: "File details" })).toHaveTextContent(
      "talk.mkv",
    );
    await screen.findByRole("slider", { name: "Playhead" });
    expect(calls.find((c) => c.cmd === "probe_media")?.args).toEqual({ path: talk.path });
  });

  it("loads a broadcast recording like any other video", async () => {
    const match: MediaInfo = {
      ...talk,
      path: "D:\\Recordings\\match.ts",
      container: "ts",
      demuxer: "mpegts",
      durationSecs: 7_200,
      video: { ...talk.video!, codec: "mpeg2video", width: 720, height: 576 },
      audio: [{ index: 1, codec: "mp2", sampleRate: 48_000, channelLayout: "stereo" }],
    };
    const { user } = setup({}, { info: match });
    await open(user, { plays: false });
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent(
      "match.ts" + "TS · 2:00:00.000 · 720 × 576 · 25 fps · MPEG-2 · MP2",
    );
    expect(screen.getByRole("slider", { name: "Playhead" })).toBeInTheDocument();
  });

  it("opens nothing when several files are dropped, and says one file at a time", async () => {
    const { calls } = setup();
    await waitFor(() => expect(drops.handler).not.toBeNull());
    act(() => drops.handler?.({ kind: "drop", paths: ["D:\\a.mp4", "D:\\b.mp4"] }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Drop one file at a time");
    expect(alert).toHaveTextContent(
      "The video splitter opens one file at a time. Nothing was opened.",
    );
    expect(calls.some((c) => c.cmd === "probe_media")).toBe(false);
  });

  it("asks before another file replaces one with markers, and keeps it on request", async () => {
    const { calls, user } = setup();
    await open(user);
    await addMarkerAt(user, 300);
    act(() => drops.handler?.({ kind: "drop", paths: ["D:\\Videos\\other.mp4"] }));

    const confirm = await screen.findByRole("dialog", { name: "Open another file?" });
    expect(confirm).toHaveTextContent("The markers on talk.mkv will be discarded.");
    await user.click(within(confirm).getByRole("button", { name: "Keep current file" }));
    expect(calls.filter((c) => c.cmd === "probe_media")).toHaveLength(1);
    expect(screen.getByRole("slider", { name: "Marker 2" })).toBeInTheDocument();
  });

  it("says a file has no video and keeps the open one", async () => {
    let next: MediaInfo = talk;
    const { user } = setup({ "plugin:dialog|open": () => next.path, probe_media: () => next });
    await open(user);
    next = { ...talk, path: "D:\\Audio\\interview.flac", container: "flac", video: null };
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No video in this file");
    expect(alert).toHaveTextContent(
      "“interview.flac” has no video stream. talk.mkv is still open. To convert audio, use the Media Converter.",
    );
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("talk.mkv");
  });

  it("says a file that was moved or deleted was not found", async () => {
    const { user } = setup({
      probe_media: () => {
        throw { code: "fileNotFound", message: "not found", detail: talk.path };
      },
    });
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("File not found");
    expect(alert).toHaveTextContent("“talk.mkv” was moved or deleted. Choose the file again.");
  });

  it("says a file that is not media cannot be read as video, whatever its name", async () => {
    const { user } = setup({
      "plugin:dialog|open": () => "D:\\notes.mp4",
      probe_media: () => {
        throw { code: "notMedia", message: "not media", detail: null };
      },
    });
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Can't read this file as video");
    expect(alert).toHaveTextContent("“notes.mp4” is not a media file, whatever its name says.");
  });

  it("says when reading a file took too long", async () => {
    const { user } = setup({
      probe_media: () => {
        throw { code: "timedOut", message: "Reading the file took too long.", detail: talk.path };
      },
    });
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Reading the file took too long");
    expect(alert).toHaveTextContent("Copy it to this computer, then open it again.");
  });

  it("names the video engine's problem when it is unavailable", async () => {
    const { user } = setup({
      probe_media: () => {
        throw {
          code: "engineDependencyMissing",
          message: "The video engine needs the system library libva.so.2, which is missing.",
          detail: "libva.so.2",
        };
      },
    });
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Video engine unavailable");
    expect(alert).toHaveTextContent("libva.so.2");
  });

  it("shows an MP4's container, duration, resolution, frame rate and codecs", async () => {
    const mp4 = {
      ...talk,
      path: "D:\\Videos\\keynote.mp4",
      container: "mp4" as const,
      video: { ...talk.video!, frameRate: 30 },
    };
    const { user } = setup({}, { info: mp4 });
    await open(user);
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent(
      "MP4 · 0:30:00.000 · 1920 × 1080 · 30 fps · H.264 · AAC",
    );
  });

  it("shows details first and builds the timeline of a long file while the window stays usable", async () => {
    let channel: { onmessage: (secs: number) => void } | undefined;
    let finish: (bytes: ArrayBuffer) => void = () => {};
    const long = frames(7_200);
    const { calls, user } = setup(
      {
        frame_table: (args) => {
          channel = args.onProgress as typeof channel;
          return new Promise<ArrayBuffer>((resolve) => (finish = resolve));
        },
      },
      { info: { ...talk, durationSecs: 7_200 }, table: long },
    );
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    expect(await screen.findByRole("region", { name: "File details" })).toHaveTextContent(
      "2:00:00.000",
    );
    act(() => channel?.onmessage(2_520));
    expect(screen.getByText("Building the timeline… 35%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Timeline progress" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "You can play the video meanwhile. Markers and frame steps become available when the timeline is ready.",
      ),
    ).toBeInTheDocument();

    // The video plays while the timeline is built; frame steps wait for it.
    await videoPlays();
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Next frame" })).toBeDisabled();

    await act(async () => finish(tableBytes(long)));
    expect(await screen.findByRole("slider", { name: "Playhead" })).toHaveAttribute(
      "aria-valuetext",
      "0:00:00.000 of 2:00:00.000",
    );
    expect(calls.filter((c) => c.cmd === "frame_table")).toHaveLength(1);
  });

  it("keeps the open file working when another file fails to open meanwhile", async () => {
    let finishTable: (bytes: ArrayBuffer) => void = () => {};
    let finishPeaks: (peaks: unknown) => void = () => {};
    let next = talk.path;
    const { calls, user } = setup({
      "plugin:dialog|open": () => next,
      probe_media: (args) => {
        if (args.path !== talk.path) throw { code: "notMedia", message: "m", detail: null };
        return talk;
      },
      frame_table: () => new Promise<ArrayBuffer>((resolve) => (finishTable = resolve)),
      compute_peaks: () => new Promise((resolve) => (finishPeaks = resolve)),
    });
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    await screen.findByText(/Building the timeline/);

    next = "D:\\notes.mp4";
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't read this file as video");

    // The open file's timeline and waveform arrive after the failure, and are used.
    await act(async () => {
      finishTable(tableBytes(TALK_FRAMES));
      finishPeaks({ peaks: [0.2, 0.8, 0.4], secondsPerPeak: 600, startSecs: 0 });
    });
    await screen.findByRole("slider", { name: "Playhead" });
    await videoPlays();
    await waitFor(() => expect(waveform.callbacks).not.toBeNull());
    expect(calls.some((c) => c.cmd === "cancel_job")).toBe(false);
    showSpan(0, 1_800);
    await addMarkerAt(user, 300);
    await waitFor(() => expect(planRequests(calls).at(-1)?.markers).toEqual([300]));
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("talk.mkv");
  });

  it("closes the file when building its timeline is cancelled", async () => {
    let jobId: unknown;
    const { calls, user } = setup({
      frame_table: (args) => {
        jobId = args.jobId;
        return new Promise(() => {});
      },
    });
    await user.click(screen.getByRole("button", { name: "Open a video file, or drop one here" }));
    await screen.findByText(/Building the timeline/);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.filter((c) => c.cmd === "cancel_job").map((c) => c.args)).toContainEqual({
      jobId,
    });
    expect(
      screen.getByRole("button", { name: "Open a video file, or drop one here" }),
    ).toBeInTheDocument();
  });
});

// ----- preview -----------------------------------------------------------------------------

describe("Video splitter: preview", () => {
  it("plays and pauses a playable file", async () => {
    const { user } = setup();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(waveform.handle.playPause).toHaveBeenCalledTimes(1);
    act(() => waveform.callbacks?.onPlayingChange(true));
    expect(screen.getByRole("button", { name: "Pause" })).toHaveAttribute("aria-pressed", "true");
  });

  it("seeks the preview where the timeline is clicked", async () => {
    const { user } = setup();
    await open(user);
    // Clicking the waveform: wavesurfer seeks and reports the time.
    act(() => waveform.callbacks?.onTime(600.02));
    expect(readout()).toHaveTextContent("0:10:00.000 / 0:30:00.000");
    // Clicking the keyframe or thumbnail lanes above it: 450 of 900 px is the middle.
    const lanes = screen.getByRole("slider", { name: "Playhead" });
    fireEvent.pointerDown(lanes.firstElementChild as HTMLElement, { clientX: 450 });
    expect(waveform.handle.seek).toHaveBeenLastCalledWith(900);
    expect(readout()).toHaveTextContent("0:15:00.000");
  });

  it("says when the video cannot be previewed, shows a still frame and offers a preview copy", async () => {
    const { calls, user } = setup(
      {},
      { info: { ...talk, audio: [{ ...talk.audio[0], codec: "opus" }] } },
    );
    await open(user, { plays: false });

    const note = screen.getByText(/This video can't be previewed here/).closest("[role=status]");
    expect(note).toHaveTextContent(
      "Audio only. This video can't be previewed here. Still frames follow the playhead.",
    );
    expect(screen.getByRole("button", { name: "Create 360p preview copy" })).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "frame_jpeg")?.args).toMatchObject({
        path: talk.path,
        timeSecs: 0,
        exact: true,
      }),
    );
    expect(await screen.findByText("Frame at 0:00:00.000")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Still frame at 0:00:00.000" })).toBeInTheDocument();
    // The audio alone keeps the clock.
    expect(document.querySelector("audio")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
  });

  it("says nothing plays when neither the video nor its audio can", async () => {
    const { user } = setup({}, { info: { ...talk, audio: [{ ...talk.audio[0], codec: "mp2" }] } });
    await open(user, { plays: false });
    expect(
      screen.getByText(/Neither the video nor its audio/).closest("[role=status]"),
    ).toHaveTextContent(
      "No preview. Neither the video nor its audio can be played here. Still frames follow the playhead.",
    );
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
  });

  it("shows the nearest keyframe while dragging and the exact frame once the playhead stops", async () => {
    // Still frames for the preview; thumbnails (64 px wide) answer at once.
    const pending: { args: Record<string, unknown>; resolve: (b: ArrayBuffer) => void }[] = [];
    const { calls, user } = setup(
      {
        frame_jpeg: (args) =>
          args.width === THUMBNAIL.width
            ? new ArrayBuffer(3)
            : new Promise<ArrayBuffer>((resolve) => pending.push({ args, resolve })),
      },
      { info: { ...talk, audio: [{ ...talk.audio[0], codec: "opus" }] } },
    );
    await open(user, { plays: false });
    await waitFor(() => expect(pending).toHaveLength(1));

    act(() => waveform.callbacks?.onDrag?.(true));
    act(() => waveform.callbacks?.onTime(t(130) + 0.02));
    await waitFor(() => expect(pending.length).toBeGreaterThanOrEqual(2));
    const dragged = pending[pending.length - 1];
    expect(dragged.args).toMatchObject({ timeSecs: t(130), exact: false });
    // The earlier request was cancelled when the newer one started.
    expect(calls.filter((c) => c.cmd === "cancel_job").map((c) => c.args.jobId)).toContain(
      pending[0].args.jobId,
    );

    act(() => waveform.callbacks?.onDrag?.(false));
    await waitFor(() => expect(pending[pending.length - 1].args.exact).toBe(true));
    const released = pending[pending.length - 1];
    // A late answer to the drag is dropped; the exact frame is shown.
    await act(async () => dragged.resolve(new ArrayBuffer(3)));
    expect(screen.queryByText("Nearest keyframe while dragging")).not.toBeInTheDocument();
    await act(async () => released.resolve(new ArrayBuffer(3)));
    expect(await screen.findByText("Frame at 0:00:05.200")).toBeInTheDocument();
  });

  it("creates a preview copy with progress, plays it, and still cuts the original", async () => {
    let channel: { onmessage: (f: number) => void } | undefined;
    let finish: (copy: PreviewCopy) => void = () => {};
    const copy = { id: "copy-1", path: "C:\\Cache\\previews\\talk preview 1.webm" };
    const { calls, user } = setup(
      {
        create_preview_copy: (args) => {
          channel = args.onProgress as typeof channel;
          return new Promise<PreviewCopy>((resolve) => (finish = resolve));
        },
        execute_video_split: () => ({
          status: "completed",
          written: ["D:\\Videos\\Talks\\talk - 01.mkv", "D:\\Videos\\Talks\\talk - 02.mkv"],
          conflicts: [],
          error: null,
        }),
      },
      { info: { ...talk, audio: [{ ...talk.audio[0], codec: "opus" }] } },
    );
    await open(user, { plays: false });
    await user.click(screen.getByRole("button", { name: "Create 360p preview copy" }));
    act(() => channel?.onmessage(0.42));
    expect(screen.getByText("Creating a 360p preview copy… 42%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Preview copy progress" })).toBeInTheDocument();

    await act(async () => finish(copy));
    expect(video().getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent(copy.path)}`);
    await videoPlays();
    expect(await screen.findByText("Preview copy, 360p")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Playing a 360p preview copy. Parts are cut from the original file. The copy is deleted when you close the file.",
      ),
    ).toBeInTheDocument();

    await waitFor(() => expect(waveform.callbacks).not.toBeNull());
    showSpan(0, 1_800);
    await addMarkerAt(user, 300);
    await waitFor(() => expect(splitButton()).toBeEnabled());
    await user.click(splitButton());
    await screen.findByRole("dialog", { name: "2 files written" });
    expect(calls.find((c) => c.cmd === "execute_video_split")?.args.request).toMatchObject({
      path: talk.path,
    });
  });

  it("cancels a preview copy being made", async () => {
    let reject: (e: unknown) => void = () => {};
    const { calls, user } = setup(
      {
        create_preview_copy: () => new Promise((_, r) => (reject = r)),
        cancel_job: (args) => {
          if (String(args.jobId).startsWith("preview-")) {
            reject({ code: "cancelled", message: "cancelled", detail: null });
          }
          return null;
        },
      },
      { info: { ...talk, audio: [{ ...talk.audio[0], codec: "opus" }] } },
    );
    await open(user, { plays: false });
    await user.click(screen.getByRole("button", { name: "Create 360p preview copy" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Create 360p preview copy" }),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.cmd === "discard_preview_copy")).toBe(false);
  });

  it("deletes its own preview copy, and only that, when the file is closed", async () => {
    const copy = { id: "copy-7", path: "C:\\Cache\\previews\\talk preview 7.webm" };
    const { calls, user, view } = setup(
      { create_preview_copy: () => copy },
      { info: { ...talk, audio: [{ ...talk.audio[0], codec: "opus" }] } },
    );
    await open(user, { plays: false });
    await user.click(screen.getByRole("button", { name: "Create 360p preview copy" }));
    await waitFor(() => expect(video().getAttribute("src")).toContain("preview%207"));

    view.unmount();
    const discarded = calls.filter((c) => c.cmd === "discard_preview_copy").map((c) => c.args);
    expect(discarded).toEqual([{ id: "copy-7" }]);
  });

  it("deletes the preview copy when another file is opened", async () => {
    const copy = { id: "copy-8", path: "C:\\Cache\\previews\\talk preview 8.webm" };
    const { calls, user } = setup(
      { create_preview_copy: () => copy },
      { info: { ...talk, audio: [{ ...talk.audio[0], codec: "opus" }] } },
    );
    await open(user, { plays: false });
    await user.click(screen.getByRole("button", { name: "Create 360p preview copy" }));
    await waitFor(() => expect(video().getAttribute("src")).toContain("preview%208"));
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "discard_preview_copy").map((c) => c.args)).toEqual([
        { id: "copy-8" },
      ]),
    );
  });
});

// ----- timeline ----------------------------------------------------------------------------

describe("Video splitter: timeline", () => {
  const keyframeCanvas = () =>
    document.querySelector('canvas[title="Keyframes"]') as HTMLCanvasElement;

  it("marks every keyframe, or their density where marks would overlap", async () => {
    const { user } = setup();
    await open(user);
    // 900 keyframes across 900 px: a density band of 3 px columns.
    expect(drawn.get(keyframeCanvas())?.filter((c) => c.startsWith("fillRect(")).length).toBe(300);
    // Zoomed in to 20 s: one 2 × 10 px tick per keyframe.
    showSpan(100, 120);
    const ticks = drawn.get(keyframeCanvas())?.filter((c) => c.startsWith("fillRect(")) ?? [];
    expect(ticks).toHaveLength(11);
    expect(ticks[0]).toBe("fillRect(-1,1,2,10)");
  });

  it("fetches thumbnails for the span in view and cancels those that left it", async () => {
    const { calls, user } = setup({ frame_jpeg: () => new Promise(() => {}) });
    await open(user);
    showSpan(100, 120);
    const thumbs = () => calls.filter((c) => c.cmd === "frame_jpeg").map((c) => c.args);
    await waitFor(() => expect(thumbs().length).toBeGreaterThanOrEqual(2));
    const inView = thumbs().slice(-2);
    for (const args of inView) {
      expect(args.exact).toBe(false);
      expect(args.timeSecs as number).toBeGreaterThanOrEqual(100);
      expect(args.timeSecs as number).toBeLessThan(120);
    }

    showSpan(1_000, 1_020);
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "cancel_job").map((c) => c.args.jobId)).toEqual(
        expect.arrayContaining(inView.map((a) => a.jobId)),
      ),
    );
    expect(thumbs().at(-1)?.timeSecs as number).toBeGreaterThanOrEqual(1_000);
  });

  it("steps one frame with the arrow keys and the buttons", async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard("{ArrowRight}");
    expect(readout()).toHaveTextContent("0:00:00.040 / 0:30:00.000");
    // The preview seeks to the middle of the frame.
    expect(waveform.handle.seek).toHaveBeenLastCalledWith(expect.closeTo(0.06, 9));
    await user.click(screen.getByRole("button", { name: "Next frame" }));
    expect(readout()).toHaveTextContent("0:00:00.080");
    await user.click(screen.getByRole("button", { name: "Previous frame" }));
    expect(readout()).toHaveTextContent("0:00:00.040");
  });

  it("steps to the next and previous keyframe", async () => {
    const { user } = setup();
    await open(user);
    playheadAt(13);
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(readout()).toHaveTextContent("0:00:02.000");
    await user.click(screen.getByRole("button", { name: "Next keyframe" }));
    expect(readout()).toHaveTextContent("0:00:04.000");
    await user.click(screen.getByRole("button", { name: "Previous keyframe" }));
    expect(readout()).toHaveTextContent("0:00:02.000");
  });

  it("adds a marker on the current frame and the parts table gains a part", async () => {
    const { user } = setup();
    await open(user);
    await addMarkerAt(user, 300);
    const handle = screen.getByRole("slider", { name: "Marker 2" });
    expect(handle).toHaveAttribute("aria-valuenow", "300");
    expect(within(partsTable()).getAllByRole("row")).toHaveLength(3);
    expect(waveform.handle.setMarkers).toHaveBeenLastCalledWith(
      [{ id: "m1", secs: t(300), suggested: false, label: "" }],
      "m1",
    );
    await user.click(screen.getByRole("button", { name: "Add marker" }));
    expect(screen.getByRole("alert")).toHaveTextContent("There is already a marker on this frame.");
  });

  it("refuses to move a marker onto another marker's frame", async () => {
    const { user } = setup();
    await open(user);
    await addMarkerAt(user, 100);
    await addMarkerAt(user, 200);
    const setMarkers = vi.mocked(waveform.handle.setMarkers);
    const before = setMarkers.mock.calls.length;
    act(() => waveform.callbacks?.onMarkerMoved("m2", t(100)));
    // The marker returns to its place: drawn again where it was.
    expect(setMarkers.mock.calls.length).toBeGreaterThan(before);
    expect(setMarkers.mock.lastCall?.[0].map((m) => m.secs)).toEqual([t(100), t(200)]);
    expect(screen.getByRole("slider", { name: "Marker 3" })).toHaveAttribute(
      "aria-valuenow",
      "200",
    );
  });

  it("moves a marker by a frame or to a keyframe from its handle, and deletes it", async () => {
    const { user } = setup();
    await open(user);
    await addMarkerAt(user, 120);
    const handle = screen.getByRole("slider", { name: "Marker 2" });
    handle.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("slider", { name: "Marker 2" })).toHaveAttribute(
      "aria-valuenow",
      "121",
    );
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(screen.getByRole("slider", { name: "Marker 2" })).toHaveAttribute(
      "aria-valuenow",
      "150",
    );
    await user.keyboard("{Delete}");
    expect(screen.queryByRole("slider", { name: "Marker 2" })).not.toBeInTheDocument();
  });

  it("edits a part's start from the parts table, snapping the typed time to a frame", async () => {
    const { user } = setup();
    await open(user);
    await addMarkerAt(user, 300);
    const row = within(partsTable()).getAllByRole("row")[2];
    row.focus();
    await user.keyboard("{F2}");
    const input = within(row).getByRole("textbox", { name: "Start of part 2" });
    await user.clear(input);
    await user.type(input, "0:00:20.011{Enter}");
    expect(screen.getByRole("slider", { name: "Marker 2" })).toHaveAttribute(
      "aria-valuenow",
      "500",
    );
  });
});

// ----- markers by interval or silence --------------------------------------------------------

describe("Video splitter: modes", () => {
  it("divides a 30-minute video into 3 equal parts on the frames nearest 10:00 and 20:00", async () => {
    const { calls, user } = setup({ generate_markers: () => [600.01, 1_199.99] });
    await open(user);
    await user.click(screen.getByRole("tab", { name: "Interval" }));
    await user.click(screen.getByRole("radio", { name: "Equal parts" }));
    await user.clear(screen.getByLabelText("Number of parts"));
    await user.type(screen.getByLabelText("Number of parts"), "3");
    await user.click(screen.getByRole("button", { name: "Generate markers" }));

    await waitFor(() => expect(splitButton()).toHaveTextContent("Split into 3 files"));
    expect(calls.find((c) => c.cmd === "generate_markers")?.args).toEqual({
      durationSecs: 1_800,
      request: { kind: "equalParts", parts: 3 },
    });
    await waitFor(() => expect(planRequests(calls).at(-1)?.markers).toEqual([15_000, 30_000]));
  });

  it("suggests a marker inside a silent gap of the audio track, for review", async () => {
    const { calls, user } = setup({
      detect_silence: () => ({ spans: [{ startSecs: 41, endSecs: 44 }], markers: [42.51] }),
    });
    await open(user);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Manual",
      "Interval",
      "Silence",
    ]);
    await user.click(screen.getByRole("tab", { name: "Silence" }));
    expect(screen.getByLabelText("Silence threshold in decibels")).toHaveValue(-50);
    expect(screen.getByLabelText("Minimum silence in seconds")).toHaveValue(1.5);
    await user.click(screen.getByRole("button", { name: "Detect silence" }));

    expect(await screen.findByText("1 marker suggested")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "detect_silence")?.args).toMatchObject({
      path: talk.path,
      audioStream: 0,
      options: { thresholdDb: -50, minDurationSecs: 1.5 },
    });
    expect(screen.getByRole("slider", { name: "Marker 2" })).toHaveAttribute(
      "aria-valuenow",
      String(Math.round(42.51 * FPS)),
    );
    expect(screen.getByText("Accept or discard the suggested markers first.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    await waitFor(() => expect(splitButton()).toBeEnabled());
  });

  it("offers no silence detection for a video without audio, and draws a flat waveform", async () => {
    const { calls, user } = setup({}, { info: { ...talk, audio: [] } });
    await open(user);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Manual",
      "Interval",
    ]);
    expect(screen.getByText("No audio")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("No audio");
    expect(calls.some((c) => c.cmd === "compute_peaks")).toBe(false);
    expect(waveform.source?.peaks.every((p) => p === 0)).toBe(true);
  });
});

// ----- cut modes ---------------------------------------------------------------------------

describe("Video splitter: cut modes", () => {
  it("shows that a lossless cut starts at the keyframe before its marker", async () => {
    const { user } = setup();
    await open(user);
    // Frame 82 is 3.28 s, 1.28 s after the keyframe at 2 s.
    await addMarkerAt(user, 82);
    const row = within(partsTable()).getAllByRole("row")[2];
    expect(row).toHaveTextContent("0:00:02.000");
    expect(row).toHaveTextContent("−1.28 s");
    expect(within(row).getByText("starts 1.28 s earlier")).toHaveClass("sr-only");
    expect(screen.getByRole("slider", { name: "Marker 2" })).toHaveAttribute(
      "aria-valuetext",
      "0:00:03.280; part starts 1.28 s earlier, at the keyframe 0:00:02.000",
    );
    // The selected marker's chip spells the shift out.
    expect(screen.getAllByText("starts 1.28 s earlier")).toHaveLength(2);
    expect(
      screen.getByText(/so 1 cut moves earlier, by up to 1\.28 s\. Parts stay MKV\./),
    ).toBeInTheDocument();
    // The ghost line is dotted.
    const lines = [...drawn.values()].flat();
    expect(lines).toContain("setLineDash([2,2])");
  });

  it("shows parts on the keyframes the cut will use when the audio starts before the video", async () => {
    // The video starts 0.5 s into the file; the preview shows its first frame at time 0.
    Object.assign(HTMLVideoElement.prototype, {
      requestVideoFrameCallback(cb: (now: number, m: { mediaTime: number }) => void) {
        queueMicrotask(() => cb(0, { mediaTime: 0 }));
        return 1;
      },
    });
    const late = frames(1_800, 0.5);
    const { calls, user } = setup({}, { table: late });
    await open(user);
    await waitFor(() => expect(waveform.handle.setMarkers).toBeDefined());
    act(() => waveform.callbacks?.onTime(late.times[82] - 0.5 + 0.02));
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard("m");

    // Markers are placed on the preview's own timeline, half a second earlier.
    expect(vi.mocked(waveform.handle.setMarkers).mock.lastCall?.[0][0].secs).toBeCloseTo(
      late.times[82] - 0.5,
    );
    // The part starts on the keyframe at 2.5 s in the cut's own time, and the plan gets frames.
    expect(within(partsTable()).getAllByRole("row")[2]).toHaveTextContent("0:00:02.500");
    await waitFor(() => expect(planRequests(calls).at(-1)?.markers).toEqual([82]));
  });

  it("names lossless parts with the source's container", async () => {
    const { user } = setup();
    await open(user);
    await addMarkerAt(user, 300);
    await addMarkerAt(user, 600);
    const preview = screen.getByRole("list", { name: "File name preview" });
    await waitFor(() =>
      expect(preview).toHaveTextContent("talk - 01.mkvtalk - 02.mkvtalk - 03.mkv"),
    );
    expect(screen.getByText(/Parts stay MKV\./)).toBeInTheDocument();
  });

  it("starts each precise part on its marker's frame", async () => {
    const webm = { ...talk, path: "D:\\Videos\\Talks\\talk.webm", container: "webm" as const };
    const vp9 = { ...webm, video: { ...talk.video!, codec: "vp9" } };
    const { calls, user } = setup(
      {
        build_video_split_plan: (args) => {
          const request = args.request as VideoPlanRequest;
          return planFor(request, {
            outputContainer: "webm",
            reencode: request.mode === "precise" ? { video: { kind: "vp9" }, audio: "opus" } : null,
          });
        },
      },
      { info: vp9 },
    );
    await open(user);
    await addMarkerAt(user, 82);
    await user.click(screen.getByRole("radio", { name: "Precise" }));
    const row = within(partsTable()).getAllByRole("row")[2];
    expect(row).toHaveTextContent("0:00:03.280");
    expect(row).toHaveTextContent("0 s");
    await waitFor(() =>
      expect(planRequests(calls).at(-1)).toMatchObject({ mode: "precise", markers: [82] }),
    );
    expect(
      await screen.findByText(/Re-encodes each part with the VP9 encoder \(libvpx-vp9\)/),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.cmd === "encoder_support")).toBe(false);
  });

  it("asks for WebM or a lossless cut when no H.264 encoder works here", async () => {
    const { calls, user } = setup({
      encoder_support: () => ({
        h264: { state: "unavailable", reason: "No H.264 encoder works on this computer." },
        hevc: { state: "unavailable", reason: "none" },
      }),
      build_video_split_plan: (args) => {
        const request = args.request as VideoPlanRequest;
        if (request.mode === "precise" && request.fallback === "ask") {
          return planFor(request, { needsChoice: "No H.264 encoder works on this computer." });
        }
        return planFor(request, {
          outputContainer: request.mode === "precise" ? "webm" : "mkv",
          reencode: request.mode === "precise" ? { video: { kind: "vp9" }, audio: "opus" } : null,
        });
      },
    });
    await open(user);
    await addMarkerAt(user, 300);
    await user.click(screen.getByRole("radio", { name: "Precise" }));

    const alert = await screen.findByText("No H.264 encoder works on this computer.");
    expect(alert.closest("[role=alert]")).toHaveTextContent(
      "Precise cuts re-encode, and this video is H.264. Choose how to split:",
    );
    expect(calls.some((c) => c.cmd === "encoder_support")).toBe(true);
    expect(splitButton()).toBeDisabled();
    expect(screen.getByText("Choose WebM or a lossless cut first.")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "WebM: VP9 video, Opus audio" }));
    await waitFor(() => expect(splitButton()).toBeEnabled());
    expect(planRequests(calls).at(-1)).toMatchObject({ mode: "precise", fallback: "webm" });
    expect(
      screen.getByText(/as WebM \(VP9 video, Opus audio\).*Names end in \.webm\./),
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "File name preview" })).toHaveTextContent(
      "talk - 01.webm",
    );
  });

  it("switches back to a lossless cut from the encoder question", async () => {
    const { user } = setup({
      encoder_support: () => ({
        h264: { state: "unavailable", reason: "none" },
        hevc: { state: "unavailable", reason: "none" },
      }),
      build_video_split_plan: (args) => {
        const request = args.request as VideoPlanRequest;
        return request.mode === "precise"
          ? planFor(request, { needsChoice: "No H.264 encoder" })
          : planFor(request);
      },
    });
    await open(user);
    await addMarkerAt(user, 300);
    await user.click(screen.getByRole("radio", { name: "Precise" }));
    await user.click(await screen.findByRole("radio", { name: "Lossless cut on keyframes" }));
    expect(screen.getByRole("radio", { name: "Lossless" })).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(splitButton()).toBeEnabled());
  });
});

// ----- output and split --------------------------------------------------------------------

async function splitWith(extra: Handlers, markers = [300]) {
  const env = setup(extra);
  await open(env.user);
  for (const m of markers) await addMarkerAt(env.user, m);
  await waitFor(() => expect(splitButton()).toBeEnabled());
  await env.user.click(splitButton());
  return env;
}

describe("Video splitter: output and split", () => {
  it("previews the names from the template", async () => {
    const { calls, user } = setup();
    await open(user);
    await addMarkerAt(user, 300);
    await addMarkerAt(user, 600);
    const preview = screen.getByRole("list", { name: "File name preview" });
    await waitFor(() => expect(within(preview).getAllByRole("listitem")).toHaveLength(3));
    expect(
      within(preview)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["talk - 01.mkv", "talk - 02.mkv", "talk - 03.mkv"]);
    expect(planRequests(calls).at(-1)).toMatchObject({
      template: "{name} - {index:02}",
      outputDir: "D:\\Videos\\Talks",
      mode: "lossless",
    });
    expect(
      screen.getByText(/Tokens: \{name\} \{title\} \{index\} \{count\} \{start\}\./),
    ).toBeInTheDocument();
  });

  it("shows the names Rust made safe from a tag with a path separator, as text", async () => {
    const { calls, user } = setup(
      {
        build_video_split_plan: (args) => {
          const plan = planFor(args.request as VideoPlanRequest);
          plan.segments = plan.segments.map((s) => ({ ...s, fileName: `____evil ${s.index}.mkv` }));
          return plan;
        },
      },
      { info: { ...talk, tags: { title: "../../evil", artist: null, album: null } } },
    );
    await open(user);
    const template = screen.getByLabelText("File name template");
    await user.clear(template);
    await user.type(template, "{{title} {{index}");
    await addMarkerAt(user, 300);
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "File name preview" })).toHaveTextContent(
        "____evil 1.mkv____evil 2.mkv",
      ),
    );
    expect(planRequests(calls).at(-1)).toMatchObject({
      template: "{title} {index}",
      outputDir: "D:\\Videos\\Talks",
    });
  });

  it("writes to a folder chosen in the app's own folder dialog, starting from the current one", async () => {
    const { calls, user } = setup({ pick_output_folder: () => "E:\\Clips" });
    await open(user);
    await addMarkerAt(user, 300);
    await user.click(screen.getByRole("button", { name: "Change…" }));
    await waitFor(() => expect(planRequests(calls).at(-1)?.outputDir).toBe("E:\\Clips"));
    expect(calls.find((c) => c.cmd === "pick_output_folder")?.args).toEqual({
      defaultPath: "D:\\Videos\\Talks",
    });
    // The plugin's dialog, which would let the webview read a chosen folder, opened only the file.
    expect(calls.filter((c) => c.cmd === "plugin:dialog|open")).toHaveLength(1);
  });

  it("says the folder is not writable and blocks the split", async () => {
    const { user } = setup({
      build_video_split_plan: () => {
        throw { code: "folderNotWritable", message: "m", detail: "D:\\Archive" };
      },
    });
    await open(user);
    await addMarkerAt(user, 300);
    const alert = await screen.findByText("Folder is not writable");
    expect(alert.closest("[role=alert]")).toHaveTextContent(
      "Desktop Toolkits can't write to D:\\Archive. Nothing was written. Choose another folder.",
    );
    expect(splitButton()).toBeDisabled();
  });

  it("marks an output named like the source and blocks the split", async () => {
    const { user } = setup({
      build_video_split_plan: () => {
        throw { code: "wouldOverwriteSource", message: "m", detail: talk.path };
      },
    });
    await open(user);
    await addMarkerAt(user, 300);
    expect(
      await screen.findByText(
        "“talk.mkv” is the source file, which is never overwritten. Change the template or the folder.",
      ),
    ).toBeInTheDocument();
    const clash = within(screen.getByRole("list", { name: "File name preview" })).getByText(
      "talk.mkv",
    );
    expect(clash).toHaveClass("text-destructive");
    expect(splitButton()).toBeDisabled();
  });

  it("lists existing files and writes nothing when the user goes back", async () => {
    const { calls, user } = await splitWith({
      execute_video_split: () => ({
        status: "conflicts",
        written: [],
        conflicts: ["talk - 01.mkv", "talk - 02.mkv"],
        error: null,
      }),
    });
    const dialog = await screen.findByRole("alertdialog", { name: "Replace 2 existing files?" });
    expect(dialog).toHaveTextContent("talk - 01.mkv");
    expect(dialog).toHaveTextContent("talk - 02.mkv");
    await user.click(within(dialog).getByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls.filter((c) => c.cmd === "execute_video_split")).toHaveLength(1);
  });

  it("replaces only the confirmed files", async () => {
    let attempt = 0;
    const { calls, user } = await splitWith({
      execute_video_split: () =>
        ++attempt === 1
          ? { status: "conflicts", written: [], conflicts: ["talk - 02.mkv"], error: null }
          : { status: "completed", written: ["a", "b"], conflicts: [], error: null },
    });
    const dialog = await screen.findByRole("alertdialog", { name: "Replace 1 existing file?" });
    await user.click(within(dialog).getByRole("button", { name: "Replace 1 file" }));
    await screen.findByRole("dialog", { name: "2 files written" });
    const requests = calls.filter((c) => c.cmd === "execute_video_split");
    expect(requests[1].args.request).toMatchObject({
      markers: [300],
      mode: "lossless",
      confirmedOverwrites: ["talk - 02.mkv"],
    });
  });

  it("shows the part being written and the overall percentage", async () => {
    let channel: { onmessage: (p: SplitProgress) => void } | undefined;
    await splitWith({
      execute_video_split: (args) => {
        channel = args.onProgress as typeof channel;
        return new Promise(() => {});
      },
    });
    const dialog = await screen.findByRole("dialog", { name: "Splitting talk.mkv" });
    act(() =>
      channel?.onmessage({
        stage: "cutting",
        segmentIndex: 2,
        segmentCount: 3,
        fileName: "talk - 02.mkv",
        segmentFraction: 0.5,
        overallFraction: 0.48,
      }),
    );
    expect(dialog).toHaveTextContent("Writing part 2 of 3: talk - 02.mkv");
    expect(dialog).toHaveTextContent("48%");
  });

  it("keeps the parts written before a cancel and lists them", async () => {
    let finish: (r: SplitResult) => void = () => {};
    const { user } = await splitWith({
      execute_video_split: () => new Promise<SplitResult>((resolve) => (finish = resolve)),
      cancel_job: () => {
        finish({
          status: "cancelled",
          written: ["D:\\Videos\\Talks\\talk - 01.mkv", "D:\\Videos\\Talks\\talk - 02.mkv"],
          conflicts: [],
          error: null,
        });
        return null;
      },
    });
    const progress = await screen.findByRole("dialog", { name: "Splitting talk.mkv" });
    await user.click(within(progress).getByRole("button", { name: "Cancel" }));
    const result = await screen.findByRole("dialog", { name: "Split cancelled" });
    expect(result).toHaveTextContent("2 files were written. No partial file was left.");
    expect(result).toHaveTextContent("talk - 01.mkv");
    expect(result).toHaveTextContent("talk - 02.mkv");
  });

  it("says the disk is full and lists the files written", async () => {
    await splitWith({
      execute_video_split: () => ({
        status: "failed",
        written: ["D:\\Videos\\Talks\\talk - 01.mkv"],
        conflicts: [],
        error: { code: "diskFull", message: "m", detail: "D:\\Videos\\Talks" },
      }),
    });
    const dialog = await screen.findByRole("dialog", { name: "The disk is full" });
    expect(dialog).toHaveTextContent("1 file was written. No partial file was left.");
    expect(dialog).toHaveTextContent("talk - 01.mkv");
  });

  it("lists the files of a finished split and opens their folder", async () => {
    const written = [
      "D:\\Videos\\Talks\\talk - 01.mkv",
      "D:\\Videos\\Talks\\talk - 02.mkv",
      "D:\\Videos\\Talks\\talk - 03.mkv",
    ];
    const { calls, user } = await splitWith(
      {
        execute_video_split: () => ({ status: "completed", written, conflicts: [], error: null }),
        "plugin:opener|reveal_item_in_dir": () => null,
      },
      [300, 600],
    );
    const dialog = await screen.findByRole("dialog", { name: "3 files written" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(3);
    await user.click(within(dialog).getByRole("button", { name: "Open folder" }));
    expect(calls.find((c) => c.cmd === "plugin:opener|reveal_item_in_dir")?.args).toMatchObject({
      paths: [written[0]],
    });
  });

  it("says the split failed in the media engine, with the files written so far", async () => {
    await splitWith({
      execute_video_split: () => ({
        status: "failed",
        written: ["D:\\Videos\\Talks\\talk - 01.mkv"],
        conflicts: [],
        error: { code: "engineFailed", message: "m", detail: "exit code 1" },
      }),
    });
    const dialog = await screen.findByRole("dialog", {
      name: "The split failed in the media engine",
    });
    expect(dialog).toHaveTextContent("The engine stopped while writing a part.");
    expect(dialog).toHaveTextContent("talk - 01.mkv");
  });

  it("splits with the keyboard alone: open, step to two frames, mark each, split", async () => {
    const { calls, user } = setup({
      execute_video_split: () => ({
        status: "completed",
        written: ["a - 01.mkv", "a - 02.mkv", "a - 03.mkv"],
        conflicts: [],
        error: null,
      }),
    });
    await user.keyboard("{Control>}o{/Control}");
    await screen.findByRole("slider", { name: "Playhead" });
    await videoPlays();
    await waitFor(() => expect(waveform.callbacks).not.toBeNull());
    showSpan(0, 1_800);

    await tabTo(user, screen.getByRole("slider", { name: "Playhead" }));
    await user.keyboard("{Shift>}{ArrowRight}{ArrowRight}{/Shift}{ArrowRight}");
    await user.keyboard("m");
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await user.keyboard("m");

    await waitFor(() => expect(splitButton()).toHaveTextContent("Split into 3 files"));
    await waitFor(() => expect(splitButton()).toBeEnabled());
    await tabTo(user, splitButton());
    await user.keyboard("{Enter}");

    await screen.findByRole("dialog", { name: "3 files written" });
    const request = calls.find((c) => c.cmd === "execute_video_split")?.args.request;
    expect(request).toMatchObject({ markers: [101, 150], mode: "lossless" });
  });
});
