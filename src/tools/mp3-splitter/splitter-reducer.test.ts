import type { AudioInfo, PlanView, SplitResult } from "@/lib/ipc";
import {
  frameAt,
  hasSuggestions,
  initialState,
  markerSecs,
  reducer,
  secsAt,
  splitBlocker,
  type Action,
  type SplitterState,
} from "./splitter-reducer";

const FRAME = 1152 / 44_100;

const info: AudioInfo = {
  path: "C:\\Music\\Live\\concert.mp3",
  durationSecs: 1_000 * FRAME,
  frameCount: 1_000,
  sampleRate: 44_100,
  samplesPerFrame: 1152,
  mpegVersion: "1",
  channelLayout: "stereo",
  bitrateKbps: 128,
  tags: { title: null, artist: null, album: null },
  hasCoverArt: false,
};

const plan: PlanView = {
  segments: [
    { index: 1, startSecs: 0, endSecs: 100 * FRAME, fileName: "concert - 01.mp3" },
    { index: 2, startSecs: 100 * FRAME, endSecs: 1_000 * FRAME, fileName: "concert - 02.mp3" },
  ],
  conflicts: [],
};

function run(actions: Action[], from: SplitterState = initialState): SplitterState {
  return actions.reduce(reducer, from);
}

function loaded(): SplitterState {
  return run([
    { type: "fileLoading", session: 1, path: info.path },
    { type: "fileLoaded", session: 1, info },
  ]);
}

const frames = (s: SplitterState) => s.markers.map((m) => m.frame);

describe("file lifecycle", () => {
  it("opens a file and defaults the output folder to the file's folder", () => {
    const s = loaded();
    expect(s.info).toEqual(info);
    expect(s.loadingPath).toBeNull();
    expect(s.folder).toBe("C:\\Music\\Live");
  });

  it("keeps a folder the user chose when another file opens", () => {
    const s = run(
      [
        { type: "folderChosen", path: "D:\\Out" },
        { type: "fileLoading", session: 2, path: "C:\\Other\\b.mp3" },
        { type: "fileLoaded", session: 2, info: { ...info, path: "C:\\Other\\b.mp3" } },
      ],
      loaded(),
    );
    expect(s.folder).toBe("D:\\Out");
  });

  it("keeps the open file when a new one fails, and shows the error", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "fileLoading", session: 2, path: "C:\\notes.mp3" },
        { type: "fileFailed", session: 2, error: { code: "notMp3", message: "m", detail: null } },
      ],
      loaded(),
    );
    expect(s.info).toEqual(info);
    expect(frames(s)).toEqual([100]);
    expect(s.fileError?.code).toBe("notMp3");
  });

  it("ignores results for an earlier file", () => {
    const s = run(
      [
        { type: "fileLoading", session: 2, path: "C:\\b.mp3" },
        { type: "fileLoaded", session: 1, info: { ...info, path: "C:\\stale.mp3" } },
        { type: "peaksLoaded", session: 1, peaks: { peaks: [1], secondsPerPeak: 1, startSecs: 0 } },
      ],
      loaded(),
    );
    expect(s.info?.path).toBe(info.path);
    expect(s.peaks).toBeNull();
  });

  it("starts a newly opened file with no markers, plan or run", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "planRequested", request: 1 },
        { type: "planLoaded", request: 1, plan },
        { type: "fileLoading", session: 2, path: "C:\\b.mp3" },
        { type: "fileLoaded", session: 2, info: { ...info, path: "C:\\b.mp3" } },
      ],
      loaded(),
    );
    expect(s.markers).toEqual([]);
    expect(s.plan).toBeNull();
  });
});

describe("placing markers by hand", () => {
  it("adds markers in frame order and selects the new one", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 600 },
        { type: "markerAdded", frame: 300 },
      ],
      loaded(),
    );
    expect(frames(s)).toEqual([300, 600]);
    expect(s.selectedMarkerId).toBe(s.markers[0].id);
  });

  it("refuses markers at the first or last frame boundary, and duplicates", () => {
    const base = run([{ type: "markerAdded", frame: 500 }], loaded());
    for (const frame of [0, 1_000, 500]) {
      const s = reducer(base, { type: "markerAdded", frame });
      expect(frames(s)).toEqual([500]);
      expect(s.notice).not.toBeNull();
    }
    expect(frames(reducer(base, { type: "markerAdded", frame: 1 }))).toEqual([1, 500]);
    expect(frames(reducer(base, { type: "markerAdded", frame: 999 }))).toEqual([500, 999]);
  });

  it("nudges a marker by one frame and stops at the limits", () => {
    let s = run([{ type: "markerAdded", frame: 998 }], loaded());
    const id = s.markers[0].id;
    s = reducer(s, { type: "markerNudged", id, delta: 1 });
    expect(frames(s)).toEqual([999]);
    s = reducer(s, { type: "markerNudged", id, delta: 1 });
    expect(frames(s)).toEqual([999]);
  });

  it("stops a marker dragged past the end at the last frame boundary", () => {
    let s = run([{ type: "markerAdded", frame: 500 }], loaded());
    s = reducer(s, { type: "markerMoved", id: s.markers[0].id, frame: 5_000 });
    expect(frames(s)).toEqual([999]);
  });

  it("refuses to move a marker onto another marker's frame", () => {
    let s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "markerAdded", frame: 200 },
      ],
      loaded(),
    );
    const before = s.markersRevision;
    s = reducer(s, { type: "markerMoved", id: s.markers[1].id, frame: 100 });
    expect(frames(s)).toEqual([100, 200]);
    expect(s.markersRevision).toBeGreaterThan(before);
  });

  it("deletes a marker, merging its two segments", () => {
    let s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "markerAdded", frame: 200 },
      ],
      loaded(),
    );
    s = reducer(s, { type: "markerDeleted", id: s.markers[0].id });
    expect(frames(s)).toEqual([200]);
  });
});

describe("suggested and generated markers", () => {
  it("replaces markers with suggestions and blocks the split until they are reviewed", () => {
    const s = run(
      [
        { type: "markerAdded", frame: 50 },
        { type: "markersReplaced", frames: [300, 300, 0, 700], suggested: true },
      ],
      loaded(),
    );
    expect(frames(s)).toEqual([300, 700]);
    expect(hasSuggestions(s)).toBe(true);
    expect(splitBlocker(s)).toBe("Accept or discard the suggested markers first.");

    const accepted = reducer(s, { type: "suggestionsAccepted" });
    expect(hasSuggestions(accepted)).toBe(false);
    expect(frames(accepted)).toEqual([300, 700]);

    const discarded = reducer(s, { type: "suggestionsDiscarded" });
    expect(discarded.markers).toEqual([]);
  });

  it("keeps suggestions suggested while they are adjusted", () => {
    let s = run([{ type: "markersReplaced", frames: [300], suggested: true }], loaded());
    s = reducer(s, { type: "markerMoved", id: s.markers[0].id, frame: 310 });
    expect(s.markers[0]).toMatchObject({ frame: 310, suggested: true });
  });

  it("generated interval markers are ordinary, editable markers", () => {
    let s = run([{ type: "markersReplaced", frames: [200, 400], suggested: false }], loaded());
    expect(hasSuggestions(s)).toBe(false);
    s = reducer(s, { type: "markerNudged", id: s.markers[0].id, delta: 1 });
    expect(frames(s)).toEqual([201, 400]);
  });
});

describe("plan and split", () => {
  it("ignores an answer for an older plan request", () => {
    const s = run(
      [
        { type: "planRequested", request: 1 },
        { type: "planRequested", request: 2 },
        { type: "planLoaded", request: 1, plan },
      ],
      loaded(),
    );
    expect(s.plan).toBeNull();
  });

  it("explains why the split cannot start", () => {
    expect(splitBlocker(initialState)).toBe("Open an MP3 file first.");
    let s = loaded();
    expect(splitBlocker(s)).toBe("Add at least one marker.");
    s = run(
      [
        { type: "markerAdded", frame: 100 },
        { type: "planRequested", request: 1 },
      ],
      s,
    );
    expect(splitBlocker(s)).toBe("Preparing the file names…");
    const failed = reducer(s, {
      type: "planFailed",
      request: 1,
      error: { code: "invalidTemplate", message: "unknown token {genre}", detail: null },
    });
    expect(splitBlocker(failed)).toBe("Fix the problem shown above first.");
    s = reducer(s, { type: "planLoaded", request: 1, plan });
    expect(splitBlocker(s)).toBeNull();
  });

  it("follows a run through progress to the result, ignoring other jobs", () => {
    const progress = {
      stage: "cutting" as const,
      segmentIndex: 1,
      segmentCount: 2,
      fileName: "concert - 01.mp3",
      segmentFraction: 0.5,
      overallFraction: 0.25,
    };
    const result: SplitResult = {
      status: "completed",
      written: ["a", "b"],
      conflicts: [],
      error: null,
    };
    let s = run([{ type: "runStarted", jobId: "split-1" }], loaded());
    s = reducer(s, { type: "runProgress", jobId: "split-other", progress });
    expect(s.run).toMatchObject({ kind: "running", progress: null });
    s = reducer(s, { type: "runProgress", jobId: "split-1", progress });
    expect(s.run).toMatchObject({ kind: "running", progress });
    s = reducer(s, { type: "runCancelling" });
    expect(s.run).toMatchObject({ cancelling: true });
    s = reducer(s, { type: "runFinished", jobId: "split-1", result });
    expect(s.run).toEqual({ kind: "finished", result });
    expect(reducer(s, { type: "runDismissed" }).run).toEqual({ kind: "idle" });
  });

  it("converts marker frames to the seconds the split uses", () => {
    const s = run([{ type: "markerAdded", frame: 300 }], loaded());
    expect(markerSecs(s)).toEqual([secsAt(info, 300)]);
    expect(frameAt(info, secsAt(info, 300))).toBe(300);
    expect(frameAt(info, 300.4 * FRAME)).toBe(300);
  });
});
