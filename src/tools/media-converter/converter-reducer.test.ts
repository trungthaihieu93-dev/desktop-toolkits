import type { ConversionPlan, EncoderSupport, MediaInfo } from "@/lib/ipc";
import {
  convertBlocker,
  currentCodec,
  currentFormat,
  currentKind,
  currentResolution,
  currentTarget,
  initialState,
  reducer,
  type Action,
  type ConverterState,
} from "./converter-reducer";

const clip: MediaInfo = {
  path: "D:\\Videos\\clip.mkv",
  container: "mkv",
  demuxer: "matroska",
  durationSecs: 754.567,
  bitrateKbps: 6_000,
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

const small: MediaInfo = {
  ...clip,
  path: "D:\\Videos\\small.mp4",
  container: "mp4",
  video: { ...clip.video!, width: 1280, height: 720 },
};

const song: MediaInfo = {
  ...clip,
  path: "D:\\Music\\song.flac",
  container: "flac",
  video: null,
  audio: [{ index: 0, codec: "flac", sampleRate: 44_100, channelLayout: "stereo" }],
};

const mf = { kind: "mediaFoundation", hardware: true } as const;
const working: EncoderSupport = {
  h264: { state: "available", encoder: { codec: "h264", ffmpegName: "h264_mf", framework: mf } },
  hevc: { state: "unavailable", reason: "No HEVC encoder on this computer" },
};
const none: EncoderSupport = {
  h264: { state: "unavailable", reason: "No H.264 encoder on this computer" },
  hevc: { state: "unavailable", reason: "No HEVC encoder on this computer" },
};

function run(actions: Action[], from: ConverterState = initialState): ConverterState {
  return actions.reduce(reducer, from);
}

const open = (info: MediaInfo, session = 1): Action[] => [
  { type: "fileLoading", session, path: info.path },
  { type: "fileLoaded", session, info },
];

function plan(extra: Partial<ConversionPlan> = {}): ConversionPlan {
  return {
    input: clip.path,
    demuxer: "matroska",
    target: { kind: "audio", format: "mp3", quality: "balanced" },
    container: "mp3",
    output: "D:\\Videos\\clip.mp3",
    fileName: "clip.mp3",
    conflict: false,
    videoEncoder: null,
    audioCodec: "mp3",
    unavailable: null,
    leftOut: [],
    durationSecs: 754.567,
    ...extra,
  };
}

describe("defaults", () => {
  it("starts a video on MP4 and waits for the encoder check", () => {
    const s = run([...open(clip), { type: "encodersChecking", request: 1 }]);
    expect(currentFormat(s)).toEqual({ kind: "video", format: "mp4" });
    expect(currentCodec(s)).toBeNull();
    expect(convertBlocker(s)).toBe("Waiting for the encoder check.");
    expect(s.folder).toBe("D:\\Videos");
  });

  it("chooses the first encoder that works and suits the file", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "encodersChecked", request: 1, support: working },
      { type: "fitChecked", session: 1, request: 1, codec: "h264", fit: { kind: "fits" } },
    ]);
    expect(currentCodec(s)).toBe("h264");
    expect(currentTarget(s)).toEqual({
      kind: "video",
      format: "mp4",
      codec: "h264",
      resolution: "source",
      quality: "balanced",
      audio: "aac",
    });
  });

  it("starts on WebM when no MP4 encoder works", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "encodersChecked", request: 1, support: none },
    ]);
    expect(currentFormat(s)).toEqual({ kind: "video", format: "webm" });
    expect(currentCodec(s)).toBe("vp9");
  });

  it("starts on WebM when the only working MP4 encoder does not suit the file", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "encodersChecked", request: 1, support: working },
      {
        type: "fitChecked",
        session: 1,
        request: 1,
        codec: "h264",
        fit: { kind: "unsuitable", reason: "This video is 10-bit" },
      },
    ]);
    expect(currentFormat(s)).toEqual({ kind: "video", format: "webm" });
  });

  it("never selects a remux by default, even when one is offered", () => {
    const s = run([
      ...open(clip),
      { type: "remuxChecked", session: 1, offers: [{ container: "mp4", leftOut: [] }] },
    ]);
    expect(currentFormat(s)?.kind).toBe("video");
    const chosen = reducer(s, {
      type: "formatChosen",
      choice: { kind: "remux", container: "mp4" },
    });
    expect(currentTarget(chosen)).toEqual({ kind: "remux", container: "mp4" });
  });

  it("offers an audio-only file audio formats only, starting on MP3", () => {
    const s = run(open(song));
    expect(currentKind(s)).toBe("audio");
    expect(currentFormat(s)).toEqual({ kind: "audio", format: "mp3" });
    expect(reducer(s, { type: "kindChosen", kind: "video" })).toBe(s);
    const webm = reducer(s, { type: "formatChosen", choice: { kind: "video", format: "webm" } });
    expect(currentFormat(webm)).toEqual({ kind: "audio", format: "mp3" });
  });

  it("takes the audio out of a video when Audio only is chosen", () => {
    const s = run([
      ...open(clip),
      { type: "kindChosen", kind: "audio" },
      { type: "formatChosen", choice: { kind: "audio", format: "opus" } },
    ]);
    expect(currentTarget(s)).toEqual({ kind: "audio", format: "opus", quality: "balanced" });
  });

  it("lets MKV take either audio codec, paired with the video codec by default", () => {
    const s = run([
      ...open(clip),
      { type: "formatChosen", choice: { kind: "video", format: "mkv" } },
      { type: "codecChosen", codec: "vp9" },
    ]);
    expect(currentTarget(s)).toMatchObject({ codec: "vp9", audio: "opus" });
    const aac = reducer(s, { type: "audioChosen", codec: "aac" });
    expect(currentTarget(aac)).toMatchObject({ format: "mkv", codec: "vp9", audio: "aac" });
    const webm = reducer(aac, {
      type: "formatChosen",
      choice: { kind: "video", format: "webm" },
    });
    expect(currentTarget(webm)).toMatchObject({ format: "webm", audio: "opus" });
  });
});

describe("unavailable choices", () => {
  it("never chooses an encoder that cannot be used", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "encodersChecked", request: 1, support: none },
      { type: "formatChosen", choice: { kind: "video", format: "mp4" } },
      { type: "codecChosen", codec: "h264" },
    ]);
    expect(s.codec).toBeNull();
    expect(currentCodec(s)).toBeNull();
    expect(convertBlocker(s)).toBe("Choose a video codec that works here.");
  });

  it("never upscales: a resolution above the source's is refused", () => {
    const s = run([...open(small), { type: "resolutionChosen", resolution: "p1080" }]);
    expect(currentResolution(s)).toBe("source");
    const lower = reducer(s, { type: "resolutionChosen", resolution: "p480" });
    expect(currentResolution(lower)).toBe("p480");
  });

  it("drops a resolution the next file cannot take", () => {
    const s = run([
      ...open(clip),
      { type: "resolutionChosen", resolution: "p1080" },
      ...open(small, 2),
    ]);
    expect(currentResolution(s)).toBe("source");
  });
});

describe("late results", () => {
  it("ignores a file that finished loading after a newer one was opened", () => {
    const s = run([
      { type: "fileLoading", session: 1, path: clip.path },
      { type: "fileLoading", session: 2, path: song.path },
      { type: "fileLoaded", session: 2, info: song },
      { type: "fileLoaded", session: 1, info: clip },
      { type: "fileFailed", session: 1, problem: { error: notMedia, path: clip.path } },
    ]);
    expect(s.info).toBe(song);
    expect(s.fileProblem).toBeNull();
  });

  it("keeps the open file and its settings when the next file cannot be read", () => {
    const s = run([
      ...open(clip),
      { type: "formatChosen", choice: { kind: "video", format: "webm" } },
      { type: "fileLoading", session: 2, path: "D:\\notes.mkv" },
      { type: "fileFailed", session: 2, problem: { error: notMedia, path: "D:\\notes.mkv" } },
    ]);
    expect(s.info).toBe(clip);
    expect(currentFormat(s)).toEqual({ kind: "video", format: "webm" });
    expect(s.fileProblem?.path).toBe("D:\\notes.mkv");
  });

  it("still takes the open file's remux offers and fits when the next file cannot be read", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "encodersChecked", request: 1, support: working },
      { type: "fileLoading", session: 2, path: "D:\\notes.mkv" },
      { type: "fileFailed", session: 2, problem: { error: notMedia, path: "D:\\notes.mkv" } },
      // The open file's checks answer after the failure.
      { type: "remuxChecked", session: 1, offers: [{ container: "mp4", leftOut: [] }] },
      { type: "fitChecked", session: 1, request: 1, codec: "h264", fit: { kind: "fits" } },
    ]);
    expect(s.info).toBe(clip);
    expect(s.session).toBe(1);
    expect(s.remux).toEqual([{ container: "mp4", leftOut: [] }]);
    expect(s.fits).toEqual({ h264: { kind: "fits" } });
    expect(s.fileProblem?.path).toBe("D:\\notes.mkv");
  });

  it("keeps the user's format when the encoder check finishes after it was chosen", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "formatChosen", choice: { kind: "video", format: "webm" } },
      { type: "encodersChecked", request: 1, support: working },
      { type: "fitChecked", session: 1, request: 1, codec: "h264", fit: { kind: "fits" } },
    ]);
    expect(currentFormat(s)).toEqual({ kind: "video", format: "webm" });
    expect(currentCodec(s)).toBe("vp9");
  });

  it("ignores an earlier encoder check, and fits for an earlier check or file", () => {
    const s = run([
      ...open(clip),
      { type: "encodersChecking", request: 1 },
      { type: "encodersChecking", request: 2 },
      { type: "encodersChecked", request: 1, support: none },
      { type: "fitChecked", session: 1, request: 1, codec: "h264", fit: { kind: "fits" } },
    ]);
    expect(s.encoders).toEqual({ kind: "checking" });
    expect(s.fits).toEqual({});
    const checked = run(
      [
        { type: "encodersChecked", request: 2, support: working },
        ...open(small, 2),
        { type: "fitChecked", session: 1, request: 2, codec: "h264", fit: { kind: "fits" } },
      ],
      s,
    );
    expect(checked.fits).toEqual({});
    expect(checked.encoders).toEqual({ kind: "checked", support: working });
  });

  it("ignores remux offers for an earlier file", () => {
    const s = run([
      ...open(clip),
      ...open(song, 2),
      { type: "remuxChecked", session: 1, offers: [{ container: "mp4", leftOut: [] }] },
    ]);
    expect(s.remux).toBeNull();
  });

  it("uses only the latest plan, and waits for it before converting", () => {
    let s = run([
      ...open(clip),
      { type: "kindChosen", kind: "audio" },
      { type: "planRequested", request: 1 },
      { type: "planRequested", request: 2 },
      { type: "planLoaded", request: 1, plan: plan({ fileName: "old.mp3" }) },
    ]);
    expect(s.plan).toBeNull();
    expect(convertBlocker(s)).toBe("Preparing the output name…");
    s = reducer(s, { type: "planLoaded", request: 2, plan: plan() });
    expect(convertBlocker(s)).toBeNull();
    s = reducer(s, { type: "planRequested", request: 3 });
    expect(convertBlocker(s)).toBe("Preparing the output name…");
  });

  it("blocks a name that is the source file", () => {
    const s = run([
      ...open(clip),
      { type: "kindChosen", kind: "audio" },
      { type: "stemChanged", stem: "clip" },
      { type: "planRequested", request: 1 },
      {
        type: "planFailed",
        request: 1,
        error: { code: "wouldOverwriteSource", message: "x", detail: clip.path },
      },
    ]);
    expect(convertBlocker(s)).toBe("This is the source file, which is never overwritten.");
  });

  it("ignores progress and results for another job", () => {
    let s = run([
      ...open(clip),
      { type: "runStarted", jobId: "convert-2", plan: plan() },
      { type: "runProgress", jobId: "convert-1", fraction: 0.9 },
      { type: "runProgress", jobId: "convert-2", fraction: 0.4 },
    ]);
    expect(s.run).toMatchObject({ kind: "running", fraction: 0.4 });
    s = reducer(s, { type: "runFinished", jobId: "convert-1", result: cancelled });
    expect(s.run.kind).toBe("running");
    s = reducer(s, { type: "runFinished", jobId: "convert-2", result: cancelled });
    expect(s.run).toMatchObject({ kind: "finished", result: cancelled });
  });
});

const notMedia = { code: "notMedia", message: "not media", detail: null } as const;
const cancelled = {
  status: "cancelled",
  output: null,
  sizeBytes: null,
  durationSecs: null,
  conflict: null,
  error: null,
} as const;
