import type { EncoderSupport, FrameTable, MediaInfo, VideoPlanView } from "@/lib/ipc";
import {
  type Action,
  initialState,
  reducer,
  splitBlocker,
  type VideoSplitterState,
} from "./video-splitter-reducer";

const info: MediaInfo = {
  path: "D:\\Videos\\Talks\\talk.mkv",
  container: "mkv",
  demuxer: "matroska",
  durationSecs: 40,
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

const table: FrameTable = {
  times: Float64Array.from({ length: 1_000 }, (_, i) => i / 25),
  keyframes: Uint32Array.from({ length: 20 }, (_, i) => i * 50),
};

const plan = (extra: Partial<VideoPlanView> = {}): VideoPlanView => ({
  mode: "lossless",
  outputContainer: "mkv",
  reencode: null,
  needsChoice: null,
  segments: [],
  conflicts: [],
  ...extra,
});

function run(actions: Action[], from: VideoSplitterState = initialState) {
  return actions.reduce(reducer, from);
}

/** A file open with its frame table, in session 1. */
function ready(): VideoSplitterState {
  return run([
    { type: "fileLoading", session: 1, path: info.path },
    { type: "fileLoaded", session: 1, info },
    { type: "tableStarted", session: 1, jobId: "frames-1" },
    { type: "tableLoaded", session: 1, table },
  ]);
}

describe("video splitter reducer: files", () => {
  it("opens a file, defaulting the output folder to the file's own", () => {
    const s = ready();
    expect(s.info).toBe(info);
    expect(s.table).toBe(table);
    expect(s.folder).toBe("D:\\Videos\\Talks");
    expect(s.cutMode).toBe("lossless");
    expect(s.preview).toEqual({ kind: "checking", request: 0 });
  });

  it("keeps the open file when another cannot be opened, or has no video", () => {
    const s = run(
      [
        { type: "fileLoading", session: 2, path: "D:\\a.flac" },
        { type: "fileFailed", session: 2, problem: { kind: "noVideo", path: "D:\\a.flac" } },
      ],
      ready(),
    );
    expect(s.info).toBe(info);
    expect(s.table).toBe(table);
    expect(s.fileProblem).toEqual({ kind: "noVideo", path: "D:\\a.flac" });
    expect(s.loadingPath).toBeNull();
  });

  it("ignores results for an earlier file once another has loaded", () => {
    const next = { ...info, path: "D:\\b.mp4" };
    const s = run(
      [
        { type: "fileLoading", session: 2, path: next.path },
        { type: "fileLoaded", session: 1, info: { ...info, path: "D:\\stale.mp4" } },
        { type: "fileLoaded", session: 2, info: next },
        { type: "tableLoaded", session: 1, table: { ...table } },
        { type: "peaksLoaded", session: 1, peaks: { peaks: [1], secondsPerPeak: 1, startSecs: 0 } },
      ],
      ready(),
    );
    expect(s.info).toBe(next);
    expect(s.session).toBe(2);
    expect(s.table).toBeNull();
    expect(s.peaks).toBeNull();
  });

  it("keeps the open file working while another is opened and fails", () => {
    const peaks = { peaks: [0.5], secondsPerPeak: 1, startSecs: 0 };
    const opening = run([
      { type: "fileLoading", session: 1, path: info.path },
      { type: "fileLoaded", session: 1, info },
      { type: "tableStarted", session: 1, jobId: "frames-1" },
    ]);
    const notMedia = { code: "notMedia" as const, message: "m", detail: null };
    const s = run(
      [
        { type: "fileLoading", session: 2, path: "D:\\b.mp4" },
        {
          type: "fileFailed",
          session: 2,
          problem: { kind: "error", error: notMedia, path: "D:\\b.mp4" },
        },
        // The open file's timeline and waveform arrive after the failure.
        { type: "tableLoaded", session: 1, table },
        { type: "peaksLoaded", session: 1, peaks },
        { type: "markerAdded", frame: 100 },
      ],
      opening,
    );
    expect(s.info).toBe(info);
    expect(s.session).toBe(1);
    expect(s.table).toBe(table);
    expect(s.tableJobId).toBeNull();
    expect(s.peaks).toBe(peaks);
    expect(s.markers.map((m) => m.frame)).toEqual([100]);
    expect(s.fileProblem).toMatchObject({ kind: "error", path: "D:\\b.mp4" });
    expect(s.loadingPath).toBeNull();
  });

  it("drops the answer for a file whose opening was superseded or closed", () => {
    const next = { ...info, path: "D:\\b.mp4" };
    const superseded = run(
      [
        { type: "fileLoading", session: 2, path: next.path },
        { type: "fileLoading", session: 3, path: "D:\\c.mp4" },
        { type: "fileFailed", session: 2, problem: { kind: "noVideo", path: next.path } },
        { type: "fileLoaded", session: 2, info: next },
      ],
      ready(),
    );
    expect(superseded.info).toBe(info);
    expect(superseded.fileProblem).toBeNull();
    expect(superseded.loadingPath).toBe("D:\\c.mp4");
    const closed = run(
      [
        { type: "fileLoading", session: 2, path: next.path },
        { type: "fileClosed" },
        { type: "fileFailed", session: 2, problem: { kind: "noVideo", path: next.path } },
      ],
      ready(),
    );
    expect(closed.info).toBeNull();
    expect(closed.fileProblem).toBeNull();
  });

  it("follows the frame table's progress for its own job only", () => {
    let s = run([
      { type: "fileLoading", session: 1, path: info.path },
      { type: "fileLoaded", session: 1, info },
      { type: "tableStarted", session: 1, jobId: "frames-1" },
    ]);
    s = run(
      [
        { type: "tableProgress", jobId: "frames-1", secs: 12 },
        { type: "tableProgress", jobId: "frames-0", secs: 30 },
      ],
      s,
    );
    expect(s.tableProgress).toBe(12);
  });

  it("forgets the file when its timeline is cancelled", () => {
    const s = run(
      [
        { type: "fileLoading", session: 1, path: info.path },
        { type: "fileLoaded", session: 1, info },
        { type: "fileClosed" },
      ],
      initialState,
    );
    expect(s.info).toBeNull();
    expect(s.session).toBe(1);
  });
});

describe("video splitter reducer: markers are frame indices", () => {
  it("adds markers on frames strictly inside the video, one per frame", () => {
    let s = run([{ type: "markerAdded", frame: 300 }], ready());
    expect(s.markers.map((m) => m.frame)).toEqual([300]);
    expect(s.selectedMarkerId).toBe(s.markers[0].id);
    s = run([{ type: "markerAdded", frame: 300 }], s);
    expect(s.markers).toHaveLength(1);
    expect(s.notice?.title).toMatch(/already a marker/);
    s = run([{ type: "markerAdded", frame: 0 }], s);
    expect(s.markers).toHaveLength(1);
    s = run([{ type: "markerAdded", frame: 999 }], s);
    expect(s.markers.map((m) => m.frame)).toEqual([300, 999]);
  });

  it("refuses a move onto another marker's frame, and the marker returns", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "markerAdded", frame: 200 },
      ],
      ready(),
    );
    const moving = s.markers[1];
    const after = run([{ type: "markerMoved", id: moving.id, frame: 100 }], s);
    expect(after.markers.map((m) => m.frame)).toEqual([100, 200]);
    expect(after.markersRevision).toBeGreaterThan(s.markersRevision);
  });

  it("selects the marker that starts a selected part", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "markerAdded", frame: 200 },
        { type: "segmentSelected", index: 3 },
      ],
      ready(),
    );
    expect(s.selectedMarkerId).toBe(s.markers[1].id);
    expect(run([{ type: "segmentSelected", index: 1 }], s).selectedMarkerId).toBeNull();
  });

  it("replaces markers with suggestions, dropping invalid and repeated frames", () => {
    const s = run(
      [{ type: "markersReplaced", frames: [0, 250, 250, 600, 5_000], suggested: true }],
      ready(),
    );
    expect(s.markers.map((m) => [m.frame, m.suggested])).toEqual([
      [250, true],
      [600, true],
    ]);
    expect(splitBlocker(s)).toBe("Accept or discard the suggested markers first.");
  });

  it("needs the frame table before any marker", () => {
    const s = run([
      { type: "fileLoading", session: 1, path: info.path },
      { type: "fileLoaded", session: 1, info },
      { type: "markerAdded", frame: 10 },
    ]);
    expect(s.markers).toEqual([]);
  });
});

describe("video splitter reducer: cut mode and plan", () => {
  it("asks again for the precise fallback whenever precise is chosen", () => {
    let s = run(
      [
        { type: "cutModeChanged", mode: "precise" },
        { type: "fallbackChosen", fallback: "webm" },
      ],
      ready(),
    );
    expect(s.fallback).toBe("webm");
    s = run(
      [
        { type: "cutModeChanged", mode: "lossless" },
        { type: "cutModeChanged", mode: "precise" },
      ],
      s,
    );
    expect(s.fallback).toBe("ask");
  });

  it("blocks the split while encoders are checked and until a needed choice is made", () => {
    let s = run(
      [
        { type: "markerAdded", frame: 300 },
        { type: "cutModeChanged", mode: "precise" },
        { type: "encodersChecking" },
      ],
      ready(),
    );
    expect(splitBlocker(s)).toBe("Waiting for the encoder check.");
    const support: EncoderSupport = {
      h264: { state: "unavailable", reason: "No H.264 encoder works on this computer." },
      hevc: { state: "unavailable", reason: "none" },
    };
    s = run(
      [
        { type: "encodersChecked", support },
        { type: "planRequested", request: 1 },
        {
          type: "planLoaded",
          request: 1,
          plan: plan({ mode: "precise", needsChoice: "No H.264 encoder" }),
        },
      ],
      s,
    );
    expect(splitBlocker(s)).toBe("Choose WebM or a lossless cut first.");
    s = run(
      [
        { type: "planRequested", request: 2 },
        {
          type: "planLoaded",
          request: 2,
          plan: plan({ mode: "precise", outputContainer: "webm" }),
        },
      ],
      s,
    );
    expect(splitBlocker(s)).toBeNull();
  });

  it("ignores a plan answering an earlier request", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 300 },
        { type: "planRequested", request: 1 },
        { type: "planRequested", request: 2 },
        { type: "planLoaded", request: 1, plan: plan({ outputContainer: "mp4" }) },
      ],
      ready(),
    );
    expect(s.plan).toBeNull();
    expect(splitBlocker(s)).toBe("Preparing the file names…");
  });

  it("explains every other reason the split cannot start", () => {
    expect(splitBlocker(initialState)).toBe("Open a video file first.");
    const loading = run([
      { type: "fileLoading", session: 1, path: info.path },
      { type: "fileLoaded", session: 1, info },
    ]);
    expect(splitBlocker(loading)).toBe("Waiting for the timeline.");
    expect(splitBlocker(ready())).toBe("Add at least one marker.");
    const failed = run(
      [
        { type: "markerAdded", frame: 300 },
        { type: "planRequested", request: 1 },
        {
          type: "planFailed",
          request: 1,
          error: { code: "wouldOverwriteSource", message: "m", detail: info.path },
        },
      ],
      ready(),
    );
    expect(splitBlocker(failed)).toBe("Fix the problem shown above first.");
  });
});

describe("video splitter reducer: preview", () => {
  it("drops a playability answer for an earlier check", () => {
    const s = run(
      [
        { type: "previewChecking", session: 1, request: 1 },
        { type: "previewChecking", session: 1, request: 2 },
        { type: "previewDecided", session: 1, request: 1, playable: false, audio: true },
      ],
      ready(),
    );
    expect(s.preview).toEqual({ kind: "checking", request: 2 });
  });

  it("measures the origin once a source plays, and falls back with or without audio", () => {
    let s = run(
      [
        { type: "previewChecking", session: 1, request: 1 },
        { type: "previewDecided", session: 1, request: 1, playable: true, audio: true },
      ],
      ready(),
    );
    expect(s.preview).toEqual({ kind: "measuring", request: 1 });
    s = run([{ type: "originMeasured", session: 1, request: 1, firstFrame: 0.5 }], s);
    expect(s.preview).toEqual({ kind: "playable", request: 1, firstFrame: 0.5 });

    s = run(
      [
        { type: "previewChecking", session: 1, request: 2 },
        { type: "previewDecided", session: 1, request: 2, playable: false, audio: true },
      ],
      s,
    );
    expect(s.preview).toEqual({ kind: "fallback", request: 2, audio: true });
    s = run([{ type: "audioFailed", session: 1, request: 2 }], s);
    expect(s.preview).toEqual({ kind: "fallback", request: 2, audio: false });
  });

  it("tracks the preview copy by its job", () => {
    let s = run(
      [
        { type: "copyStarted", jobId: "preview-1" },
        { type: "copyProgress", jobId: "preview-1", fraction: 0.4 },
        { type: "copyProgress", jobId: "preview-0", fraction: 0.9 },
      ],
      ready(),
    );
    expect(s.copy).toEqual({ kind: "creating", jobId: "preview-1", fraction: 0.4 });
    s = run(
      [
        { type: "copyFinished", jobId: "preview-0", copy: { id: "x", path: "p" }, error: null },
        {
          type: "copyFinished",
          jobId: "preview-1",
          copy: { id: "c1", path: "C:\\cache\\talk preview.webm" },
          error: null,
        },
      ],
      s,
    );
    expect(s.copy).toEqual({ kind: "ready", id: "c1", path: "C:\\cache\\talk preview.webm" });
  });

  it("returns to no copy when its creation is cancelled", () => {
    const s = run(
      [
        { type: "copyStarted", jobId: "preview-1" },
        { type: "copyFinished", jobId: "preview-1", copy: null, error: null },
      ],
      ready(),
    );
    expect(s.copy).toEqual({ kind: "none" });
  });
});

describe("video splitter reducer: split run", () => {
  it("follows progress of its own job and finishes once", () => {
    const s = run(
      [
        { type: "runStarted", jobId: "split-1" },
        {
          type: "runProgress",
          jobId: "split-0",
          progress: {
            stage: "cutting",
            segmentIndex: 1,
            segmentCount: 3,
            fileName: "x",
            segmentFraction: 0,
            overallFraction: 0.9,
          },
        },
      ],
      ready(),
    );
    expect(s.run).toEqual({ kind: "running", jobId: "split-1", progress: null, cancelling: false });
    const done = run(
      [
        {
          type: "runFinished",
          jobId: "split-1",
          result: { status: "completed", written: ["a"], conflicts: [], error: null },
        },
      ],
      s,
    );
    expect(done.run.kind).toBe("finished");
  });
});
