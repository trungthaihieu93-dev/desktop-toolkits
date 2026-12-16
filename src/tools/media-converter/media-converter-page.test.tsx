import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { baseName, dirName } from "@/lib/format";
import type {
  ConversionPlan,
  ConversionPlanRequest,
  ConversionRequest,
  ConversionResult,
  EncoderSupport,
  MediaInfo,
} from "@/lib/ipc";
import type { FileDropEvent } from "@/lib/ipc/system";
import { mockTauri } from "@/test/tauri";
import { MediaConverterPage } from "./media-converter-page";

// ----- test doubles ------------------------------------------------------------------------

const drops = vi.hoisted(() => ({ handler: null as ((e: FileDropEvent) => void) | null }));

vi.mock("@/lib/ipc/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ipc/system")>();
  return {
    ...actual,
    onFileDrop: (handler: (e: FileDropEvent) => void) => {
      drops.handler = handler;
      return Promise.resolve(() => {});
    },
  };
});

beforeEach(() => {
  drops.handler = null;
});

// ----- fixtures ----------------------------------------------------------------------------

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
  otherStreamCount: 1,
  tags: { title: null, artist: null, album: null },
  hasCoverArt: false,
  coverArtStream: null,
};

const trip: MediaInfo = {
  ...clip,
  path: "D:\\Videos\\trip.mkv",
  durationSecs: 242.1,
  video: { ...clip.video!, codec: "vp9", width: 1280, height: 720 },
  audio: [{ index: 1, codec: "vorbis", sampleRate: 48_000, channelLayout: "stereo" }],
  otherStreamCount: 0,
};

const song: MediaInfo = {
  path: "D:\\Music\\song.flac",
  container: "flac",
  demuxer: "flac",
  durationSecs: 252,
  bitrateKbps: 900,
  video: null,
  audio: [{ index: 0, codec: "flac", sampleRate: 44_100, channelLayout: "stereo" }],
  otherStreamCount: 0,
  tags: { title: "Song", artist: "Band", album: "Album" },
  hasCoverArt: true,
  coverArtStream: 1,
};

const mf = { kind: "mediaFoundation", hardware: true } as const;
const WORKING: EncoderSupport = {
  h264: { state: "available", encoder: { codec: "h264", ffmpegName: "h264_mf", framework: mf } },
  hevc: { state: "unavailable", reason: "This computer has no working HEVC encoder" },
};
const NONE: EncoderSupport = {
  h264: { state: "unavailable", reason: "No H.264 encoder on this computer (Media Foundation)" },
  hevc: { state: "unavailable", reason: "No HEVC encoder on this computer (Media Foundation)" },
};

// What each container holds, as media-core's remux table says, for the plan double below.
const HOLDS: Record<string, string[]> = {
  mp4: ["h264", "hevc", "vp9", "av1", "aac", "mp3", "opus", "flac"],
  webm: ["vp8", "vp9", "av1", "opus", "vorbis"],
  m4a: ["aac", "alac"],
  mp3: ["mp3"],
  flac: ["flac"],
  opus: ["opus"],
};
const holds = (container: string, codec: string) =>
  container === "mkv" || (HOLDS[container] ?? []).includes(codec);

const stripExtension = (name: string) => name.slice(0, name.lastIndexOf("."));

interface World {
  info: MediaInfo;
  support: EncoderSupport;
  /** Operating-system encoders that work here but not for this file, with Rust's reason. */
  unsuitable: Partial<Record<"h264" | "hevc", string>>;
  /** Names already in the output folder. */
  existing: string[];
}

/** plan_conversion as media-core answers it: remux fit, encoders, default name and guard. */
function rustPlan(world: World, request: ConversionPlanRequest): ConversionPlan {
  const { info } = world;
  const target = request.target;
  const container = target.kind === "remux" ? target.container : target.format;
  let leftOut: string[] = [];
  let videoEncoder: ConversionPlan["videoEncoder"] = null;
  let unavailable: string | null = null;
  if (target.kind === "remux") {
    const fits =
      container !== info.container &&
      (!info.video || holds(container, info.video.codec)) &&
      info.audio.every((a) => holds(container, a.codec));
    if (!fits) {
      throw {
        code: "invalidSettings",
        message: `the streams of this file cannot be copied into ${container.toUpperCase()}`,
        detail: null,
      };
    }
    if (info.otherStreamCount > 0) {
      leftOut = [`${info.otherStreamCount} other stream (subtitles or data)`];
    }
  }
  if (target.kind === "video") {
    if (target.codec === "vp9" || target.codec === "av1") videoEncoder = { kind: target.codec };
    else {
      const availability = world.support[target.codec];
      if (availability.state !== "available") unavailable = availability.reason;
      else if (world.unsuitable[target.codec]) unavailable = world.unsuitable[target.codec]!;
      else videoEncoder = { kind: "os", encoder: availability.encoder };
    }
  }
  const sourceStem = stripExtension(baseName(info.path));
  const isSource = (stem: string) =>
    request.outputDir === dirName(info.path) &&
    `${stem}.${container}`.toLowerCase() === baseName(info.path).toLowerCase();
  const stem = request.fileStem.trim()
    ? request.fileStem
    : isSource(sourceStem)
      ? `${sourceStem} (converted)`
      : sourceStem;
  if (isSource(stem)) {
    throw {
      code: "wouldOverwriteSource",
      message: "The output would overwrite the source file.",
      detail: info.path,
    };
  }
  const fileName = `${stem}.${container}`;
  return {
    input: info.path,
    demuxer: info.demuxer,
    target,
    container,
    output: `${request.outputDir}\\${fileName}`,
    fileName,
    conflict: world.existing.includes(fileName),
    videoEncoder,
    audioCodec: null,
    unavailable,
    leftOut,
    durationSecs: info.durationSecs,
  };
}

function completed(request: ConversionRequest, extra: Partial<ConversionResult> = {}) {
  const container =
    request.target.kind === "remux" ? request.target.container : request.target.format;
  const name = `${request.fileStem || "clip"}.${container}`;
  return {
    status: "completed",
    output: `${request.outputDir}\\${name}`,
    sizeBytes: 182_400_000,
    durationSecs: 754.567,
    conflict: null,
    error: null,
    ...extra,
  } satisfies ConversionResult;
}

type Handlers = Parameters<typeof mockTauri>[0];

function setup(extra: Handlers = {}, world: Partial<World> = {}) {
  const w: World = { info: clip, support: WORKING, unsuitable: {}, existing: [], ...world };
  const calls = mockTauri({
    "plugin:dialog|open": () => w.info.path,
    probe_media: () => w.info,
    encoder_support: () => w.support,
    plan_conversion: (args) => rustPlan(w, args.request as ConversionPlanRequest),
    execute_conversion: (args) => completed(args.request as ConversionRequest),
    cancel_job: () => null,
    ...extra,
  });
  const user = userEvent.setup();
  render(<MediaConverterPage />);
  return { calls, user, world: w };
}

type User = ReturnType<typeof userEvent.setup>;
type Calls = ReturnType<typeof setup>["calls"];

const convertButton = () => screen.getByRole("button", { name: "Convert" });
const formatGroup = () => screen.getByRole("radiogroup", { name: "Format" });
const formatRadio = (name: string | RegExp) => within(formatGroup()).getByRole("radio", { name });
const nameField = () => screen.getByRole("textbox", { name: "File name" });
const executions = (calls: Calls) =>
  calls
    .filter((c) => c.cmd === "execute_conversion")
    .map((c) => c.args.request as ConversionRequest);

async function open(user: User) {
  await user.click(screen.getByRole("button", { name: "Open a media file, or drop one here" }));
  await screen.findByRole("region", { name: "File details" });
}

/** Waits until Convert can run with the current choices. */
async function ready() {
  await waitFor(() => expect(convertButton()).toBeEnabled());
}

async function convert(user: User) {
  await ready();
  await user.click(convertButton());
}

/** Moves focus with Tab until the element has it. */
async function tabTo(user: User, target: HTMLElement) {
  for (let i = 0; i < 60 && document.activeElement !== target; i++) await user.tab();
  expect(document.activeElement).toBe(target);
}

// ----- opening files -----------------------------------------------------------------------

describe("Media converter: opening files", () => {
  it("shows the container, duration, streams and resolution of a video", async () => {
    const { calls, user } = setup();
    await open(user);
    const details = screen.getByRole("region", { name: "File details" });
    expect(details).toHaveTextContent(
      "clip.mkv" + "MKV · 0:12:34.567 · H.264, 1920 × 1080 · AAC, stereo · 1 other stream",
    );
    const dialog = calls.find((c) => c.cmd === "plugin:dialog|open");
    expect(JSON.stringify(dialog?.args)).toContain("flac");
    expect(calls.find((c) => c.cmd === "probe_media")?.args).toEqual({ path: clip.path });
  });

  it("says a file cannot be read, and changes nothing else", async () => {
    let next = clip.path;
    const { user } = setup({
      "plugin:dialog|open": () => next,
      probe_media: (args) => {
        if (args.path === clip.path) return clip;
        throw { code: "notMedia", message: "not media", detail: args.path };
      },
    });
    await open(user);
    await user.click(formatRadio("WebM"));
    next = "D:\\Videos\\notes.mkv";
    await user.click(screen.getByRole("button", { name: "Open file…" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Can't read this file");
    expect(alert).toHaveTextContent("“notes.mkv” is not a media file. Nothing else changed.");
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("clip.mkv");
    expect(formatRadio("WebM")).toHaveAttribute("aria-checked", "true");
  });

  it("names a missing file and an unavailable video engine", async () => {
    let answer: unknown = { code: "fileNotFound", message: "not found", detail: clip.path };
    const { user } = setup({
      probe_media: () => {
        throw answer;
      },
    });
    await user.click(screen.getByRole("button", { name: "Open a media file, or drop one here" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "File not found“clip.mkv” was moved or deleted. Choose the file again.",
    );
    answer = { code: "engineUnavailable", message: "m", detail: "dtk-ffmpeg-video is missing" };
    await user.click(screen.getByRole("button", { name: "Open a media file, or drop one here" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Video engine unavailableThe video engine bundled with Desktop Toolkits could not be started (dtk-ffmpeg-video is missing). Reinstall the app to restore it.",
      ),
    );
  });

  it("opens a single dropped file, and nothing when several are dropped", async () => {
    const { calls } = setup();
    await waitFor(() => expect(drops.handler).not.toBeNull());
    act(() => drops.handler?.({ kind: "drop", paths: ["D:\\a.mp4", "D:\\b.mp4"] }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Drop one file at a timeThe media converter opens one file at a time. Nothing was opened.",
    );
    expect(calls.some((c) => c.cmd === "probe_media")).toBe(false);

    act(() => drops.handler?.({ kind: "drop", paths: [clip.path] }));
    expect(await screen.findByRole("region", { name: "File details" })).toHaveTextContent(
      "clip.mkv",
    );
  });

  it("ignores a file that finished loading after a newer one was opened", async () => {
    let finishFirst: ((info: MediaInfo) => void) | undefined;
    setup({
      probe_media: (args) =>
        args.path === song.path
          ? song
          : new Promise<MediaInfo>((resolve) => (finishFirst = resolve)),
    });
    await waitFor(() => expect(drops.handler).not.toBeNull());
    act(() => drops.handler?.({ kind: "drop", paths: [clip.path] }));
    await waitFor(() => expect(finishFirst).toBeDefined());
    act(() => drops.handler?.({ kind: "drop", paths: [song.path] }));
    const details = await screen.findByRole("region", { name: "File details" });
    expect(details).toHaveTextContent("song.flac");
    await act(async () => finishFirst?.(clip));
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("song.flac");
  });
});

// ----- output kinds and formats -------------------------------------------------------------

describe("Media converter: kinds and formats", () => {
  it("offers only audio formats for an audio-only file", async () => {
    const { user } = setup({}, { info: song });
    await open(user);
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent(
      "FLAC · 0:04:12.000 · FLAC, 44.1 kHz, stereo · Tags · Cover art",
    );
    const video = screen.getByRole("radio", { name: "Video" });
    expect(video).toHaveAttribute("aria-disabled", "true");
    expect(video).toHaveAccessibleDescription(
      "This file has no video, so only audio formats are offered.",
    );
    await user.click(video);
    expect(screen.getByRole("radio", { name: "Audio only" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    for (const name of ["MP4", "WebM", "MKV"]) {
      expect(within(formatGroup()).queryByRole("radio", { name })).toBeNull();
    }
    expect(formatRadio("MP3")).toHaveAttribute("aria-checked", "true");
    expect(formatRadio("AAC (M4A)")).toBeInTheDocument();
  });

  it("converts to WebM with VP9 at 720p, balanced", async () => {
    const { calls, user } = setup();
    await open(user);
    await user.click(formatRadio("WebM"));
    expect(screen.getByRole("radio", { name: "VP9" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "720p" }));
    expect(screen.getByRole("radio", { name: "Balanced" })).toBeChecked();
    expect(screen.getByText("Opus (the only audio codec in WebM)")).toBeInTheDocument();
    await convert(user);

    expect(executions(calls)[0]).toMatchObject({
      path: clip.path,
      target: {
        kind: "video",
        format: "webm",
        codec: "vp9",
        resolution: "p720",
        quality: "balanced",
        audio: "opus",
      },
      outputDir: "D:\\Videos",
      fileStem: "",
      confirmedOverwrite: null,
    });
  });

  it("never upscales: 1080p and 2160p are disabled for a 720p source", async () => {
    const { user } = setup({}, { info: trip });
    await open(user);
    await user.click(formatRadio("WebM"));
    const reason =
      "Never upscaled: 1080p and 2160p are above the source's 720p. The aspect ratio is kept.";
    for (const name of ["1080p", "2160p"]) {
      const option = screen.getByRole("radio", { name });
      expect(option).toHaveAttribute("aria-disabled", "true");
      expect(option).toHaveAccessibleDescription(reason);
      await user.click(option);
      expect(option).toHaveAttribute("aria-checked", "false");
    }
    expect(screen.getByRole("radio", { name: "720p" })).not.toHaveAttribute("aria-disabled");
  });

  it("extracts the soundtrack of a video as Opus", async () => {
    const { calls, user } = setup();
    await open(user);
    await user.click(screen.getByRole("radio", { name: "Audio only" }));
    expect(formatRadio("MP3")).toHaveAttribute("aria-checked", "true");
    expect(within(formatGroup()).queryByRole("radio", { name: /Remux/ })).toBeNull();
    await user.click(formatRadio("Opus"));
    await convert(user);
    expect(executions(calls)[0].target).toEqual({
      kind: "audio",
      format: "opus",
      quality: "balanced",
    });
  });

  it("converts a tagged FLAC with cover art to MP3, keeping both", async () => {
    const { calls, user } = setup({}, { info: song });
    await open(user);
    expect(formatRadio("MP3")).toHaveAccessibleDescription("Keeps tags and cover art.");
    expect(formatRadio("WAV")).toHaveAccessibleDescription("Keeps tags.");
    await user.click(screen.getByRole("radio", { name: "High" }));
    await convert(user);
    expect(executions(calls)[0].target).toEqual({ kind: "audio", format: "mp3", quality: "high" });
  });

  it("explains each audio format's quality setting", async () => {
    const { user } = setup({}, { info: song });
    await open(user);
    expect(screen.getByRole("radio", { name: "Small" })).toHaveAccessibleDescription(
      "Smallest file; some loss you may notice.",
    );
    await user.click(formatRadio("WAV"));
    expect(screen.getByText("WAV is uncompressed; there is no quality setting.")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Quality" })).toBeNull();
    await user.click(formatRadio("Opus"));
    expect(screen.getByRole("group", { name: "Quality" })).toBeInTheDocument();
  });
});

// ----- remux -------------------------------------------------------------------------------

describe("Media converter: remux", () => {
  it("offers a lossless remux from MKV to MP4 without selecting it, and copies the streams", async () => {
    const { calls, user } = setup();
    await open(user);
    const remux = await within(formatGroup()).findByRole("radio", {
      name: "Remux to MP4 Lossless, instant",
    });
    expect(remux).toHaveAttribute("aria-checked", "false");
    expect(remux).toHaveAccessibleDescription(
      "Copies H.264 and AAC unchanged. Leaves out: 1 other stream (subtitles or data).",
    );
    expect(formatRadio("MP4")).toHaveAttribute("aria-checked", "true");
    // No remux to the source's own container; WebM cannot hold H.264.
    expect(within(formatGroup()).getAllByRole("radio", { name: /^Remux/ })).toHaveLength(1);

    await user.click(remux);
    const settings = screen.getByRole("region", { name: "Settings" });
    expect(settings).toHaveTextContent(
      "Remux to MP4 copies the H.264 video and AAC audio unchanged, so codec, resolution and quality don't apply.",
    );
    expect(within(settings).queryByRole("radiogroup")).toBeNull();
    await convert(user);
    expect(executions(calls)[0].target).toEqual({ kind: "remux", container: "mp4" });
  });

  it("offers no remux to a container the streams do not fit", async () => {
    const { user } = setup({}, { info: trip, support: NONE });
    await open(user);
    expect(
      await within(formatGroup()).findByRole("radio", { name: /^Remux to WebM/ }),
    ).toBeInTheDocument();
    expect(within(formatGroup()).queryByRole("radio", { name: /^Remux to MP4/ })).toBeNull();
  });
});

// ----- encoders ----------------------------------------------------------------------------

describe("Media converter: encoders", () => {
  it("shows H.264 disabled with the missing system encoder, and points to WebM", async () => {
    const { user } = setup({}, { support: NONE });
    await open(user);
    // No MP4 encoder works, so WebM is the default.
    await waitFor(() => expect(formatRadio("WebM")).toHaveAttribute("aria-checked", "true"));

    await user.click(formatRadio("MP4"));
    const h264 = screen.getByRole("radio", { name: "H.264" });
    expect(h264).toHaveAttribute("aria-disabled", "true");
    expect(h264).toHaveAccessibleDescription(
      "No H.264 encoder on this computer (Media Foundation).",
    );
    expect(screen.getByRole("note")).toHaveTextContent(
      "No MP4 encoder works on this computer. WebM works everywhere",
    );
    expect(convertButton()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Use WebM" }));
    expect(formatRadio("WebM")).toHaveAttribute("aria-checked", "true");
  });

  it("says H.264 could not be checked because it was busy, and checks again on request", async () => {
    let support: EncoderSupport = {
      ...WORKING,
      h264: { state: "unknown", reason: "The H.264 encoder is busy" },
    };
    const { calls, user } = setup({ encoder_support: () => support });
    await open(user);
    await user.click(formatRadio("MP4"));
    const h264 = await screen.findByRole("radio", { name: "H.264" });
    await waitFor(() =>
      expect(h264).toHaveAccessibleDescription(
        "The check was inconclusive: the H.264 encoder is busy.",
      ),
    );
    expect(h264).toHaveTextContent("Not checked");

    support = WORKING;
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "H.264" })).toHaveAttribute("aria-checked", "true"),
    );
    expect(calls.filter((c) => c.cmd === "encoder_support").map((c) => c.args)).toEqual([
      { recheck: false },
      { recheck: true },
    ]);
  });

  it("says why an encoder that works here does not suit a 10-bit file", async () => {
    const reason = "This video is 10-bit; the Media Foundation path encodes 8-bit only";
    const { user } = setup({}, { unsuitable: { h264: reason } });
    await open(user);
    await user.click(formatRadio("MKV"));
    const h264 = screen.getByRole("radio", { name: "H.264" });
    await waitFor(() => expect(h264).toHaveTextContent("Doesn't suit this file"));
    expect(h264).toHaveAccessibleDescription(`${reason}.`);
    expect(screen.getByRole("radio", { name: "VP9" })).toHaveAttribute("aria-checked", "true");
  });

  it("waits for the encoder check before converting, and keeps a format chosen meanwhile", async () => {
    let finish: ((support: EncoderSupport) => void) | undefined;
    const { user } = setup({
      encoder_support: () => new Promise<EncoderSupport>((resolve) => (finish = resolve)),
    });
    await open(user);
    expect(screen.getByRole("radiogroup", { name: "Video codec" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getByText("Checking encoders…")).toBeInTheDocument();
    expect(screen.getByText("Waiting for the encoder check.")).toBeInTheDocument();
    expect(convertButton()).toBeDisabled();

    await user.click(formatRadio("WebM"));
    await act(async () => finish?.(WORKING));
    expect(formatRadio("WebM")).toHaveAttribute("aria-checked", "true");
    await ready();
  });
});

// ----- output name -------------------------------------------------------------------------

describe("Media converter: output name", () => {
  it("names a same-format output in the source's folder “(converted)”", async () => {
    const { user } = setup();
    await open(user);
    await user.click(formatRadio("MKV"));
    await waitFor(() => expect(nameField()).toHaveValue("clip (converted)"));
    expect(nameField()).toHaveAccessibleDescription(".mkv");
    await user.click(formatRadio("MP4"));
    await waitFor(() => expect(nameField()).toHaveValue("clip"));
  });

  it("refuses the source's own name before anything is written", async () => {
    const { calls, user } = setup();
    await open(user);
    await user.click(formatRadio("MKV"));
    await ready();
    await user.clear(nameField());
    await user.type(nameField(), "Clip");
    const error =
      "This is the source file, which is never overwritten. Choose another name or folder.";
    await waitFor(() => expect(nameField()).toHaveAttribute("aria-invalid", "true"));
    expect(nameField()).toHaveAccessibleDescription(`.mkv ${error}`);
    expect(convertButton()).toBeDisabled();
    expect(convertButton()).toHaveAccessibleDescription(error);
    expect(executions(calls)).toHaveLength(0);
  });

  it("says the source would be overwritten when Rust refuses it after a confirmed replacement", async () => {
    const { calls, user } = setup(
      {
        execute_conversion: (args) => {
          const request = args.request as ConversionRequest;
          if (request.confirmedOverwrite === null) {
            return { ...completed(request), status: "conflict", conflict: "clip.mp4" };
          }
          return {
            ...completed(request),
            status: "failed",
            output: null,
            error: {
              code: "wouldOverwriteSource",
              message: "The output would overwrite the source file.",
              detail: clip.path,
            },
          };
        },
      },
      {},
    );
    await open(user);
    await convert(user);
    const confirm = await screen.findByRole("alertdialog", { name: "Replace clip.mp4?" });
    await user.click(within(confirm).getByRole("button", { name: "Replace file" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "This would overwrite the source file",
    });
    expect(dialog).toHaveTextContent(
      "The output is clip.mkv itself, so nothing was written and the source is unchanged.",
    );
    expect(executions(calls).map((r) => r.confirmedOverwrite)).toEqual([null, "clip.mp4"]);
  });

  it("asks before replacing an existing file, and going back writes nothing", async () => {
    const { calls, user } = setup({}, { existing: ["clip.mp4"] });
    await open(user);
    await convert(user);
    const dialog = await screen.findByRole("alertdialog", { name: "Replace clip.mp4?" });
    expect(dialog).toHaveTextContent(
      "A file with this name already exists in D:\\Videos and will be replaced.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(executions(calls)).toHaveLength(0);

    await convert(user);
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Replace file",
      }),
    );
    await screen.findByRole("dialog", { name: "clip.mp4 written" });
    expect(executions(calls)[0].confirmedOverwrite).toBe("clip.mp4");
  });

  it("writes to a folder the user chooses, and says when it is not writable", async () => {
    const { calls, user } = setup({
      pick_output_folder: () => "D:\\Archive",
      plan_conversion: (args) => {
        const request = args.request as ConversionPlanRequest;
        if (request.outputDir === "D:\\Archive") {
          throw { code: "folderNotWritable", message: "m", detail: "D:\\Archive" };
        }
        return rustPlan({ info: clip, support: WORKING, unsuitable: {}, existing: [] }, request);
      },
    });
    await open(user);
    await user.click(screen.getByRole("button", { name: "Change…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Folder is not writableDesktop Toolkits can't write to D:\\Archive. Nothing was written. Choose another folder.",
    );
    expect(screen.getByRole("textbox", { name: "Output folder" })).toHaveValue("D:\\Archive");
    expect(convertButton()).toBeDisabled();
    // The folder comes from Rust's dialog, which does not let the webview read it; the plugin's
    // dialog opened only the file.
    expect(calls.find((c) => c.cmd === "pick_output_folder")?.args).toEqual({
      defaultPath: "D:\\Videos",
    });
    expect(calls.filter((c) => c.cmd === "plugin:dialog|open")).toHaveLength(1);
  });
});

// ----- running -----------------------------------------------------------------------------

describe("Media converter: progress and result", () => {
  it("shows the percentage, and cancelling leaves no file", async () => {
    let channel: { onmessage: (fraction: number) => void } | undefined;
    let finish: ((result: ConversionResult) => void) | undefined;
    const { calls, user } = setup({
      execute_conversion: (args) => {
        channel = args.onProgress as typeof channel;
        return new Promise<ConversionResult>((resolve) => (finish = resolve));
      },
    });
    await open(user);
    await convert(user);
    const dialog = await screen.findByRole("dialog", { name: "Converting clip.mkv" });
    expect(dialog).toHaveTextContent("Writing clip.mp4 · H.264 · 1080p · Balanced");
    act(() => channel?.onmessage(0.5));
    expect(dialog).toHaveTextContent("50%");
    expect(within(dialog).getByRole("progressbar", { name: "Conversion progress" })).toBeVisible();

    await user.keyboard("{Escape}");
    const jobId = calls.find((c) => c.cmd === "execute_conversion")?.args.jobId;
    expect(calls.find((c) => c.cmd === "cancel_job")?.args).toEqual({ jobId });
    expect(dialog).toHaveTextContent("Cancelling…");
    await act(async () =>
      finish?.({
        status: "cancelled",
        output: null,
        sizeBytes: null,
        durationSecs: null,
        conflict: null,
        error: null,
      }),
    );
    const cancelled = await screen.findByRole("dialog", { name: "Conversion cancelled" });
    expect(cancelled).toHaveTextContent("No file was written, and no temporary file was left.");
  });

  it("says the disk is full and that no partial file remains", async () => {
    const { user } = setup({
      execute_conversion: (args) => ({
        ...completed(args.request as ConversionRequest),
        status: "failed",
        output: null,
        error: { code: "diskFull", message: "The disk is full.", detail: "D:\\Videos" },
      }),
    });
    await open(user);
    await convert(user);
    const dialog = await screen.findByRole("alertdialog", { name: "The disk is full" });
    expect(dialog).toHaveTextContent(
      "clip.mp4 could not be written to D:\\Videos, and no partial file was left.",
    );
  });

  it("shows the size and duration when finished, and opens the folder", async () => {
    const { calls, user } = setup({ "plugin:opener|reveal_item_in_dir": () => null });
    await open(user);
    await convert(user);
    const dialog = await screen.findByRole("dialog", { name: "clip.mp4 written" });
    expect(dialog).toHaveTextContent("Size182.4 MB");
    expect(dialog).toHaveTextContent("Duration0:12:34.567");
    expect(dialog).toHaveTextContent("FolderD:\\Videos");
    await user.click(within(dialog).getByRole("button", { name: "Show in folder" }));
    expect(calls.find((c) => c.cmd === "plugin:opener|reveal_item_in_dir")?.args).toMatchObject({
      paths: ["D:\\Videos\\clip.mp4"],
    });
  });

  it("says the operating-system encoder failed on this file and suggests WebM", async () => {
    const { user } = setup({
      execute_conversion: (args) => ({
        ...completed(args.request as ConversionRequest),
        status: "failed",
        output: null,
        error: { code: "engineFailed", message: "The media engine reported an error.", detail: "" },
      }),
    });
    await open(user);
    await convert(user);
    const dialog = await screen.findByRole("alertdialog", {
      name: "The H.264 encoder failed on this file",
    });
    expect(dialog).toHaveTextContent(
      "Media Foundation's H.264 encoder stopped with an error partway through. No partial file was left. WebM uses an encoder bundled with the app",
    );
    await user.click(within(dialog).getByRole("button", { name: "Use WebM" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(formatRadio("WebM")).toHaveAttribute("aria-checked", "true");
  });

  it("names an engine failure and a name that appeared after confirming", async () => {
    let error = { code: "engineFailed", message: "m", detail: "" };
    const { user } = setup({
      execute_conversion: (args) => ({
        ...completed(args.request as ConversionRequest),
        status: "failed",
        output: null,
        error,
      }),
    });
    await open(user);
    await user.click(formatRadio("WebM"));
    await convert(user);
    let dialog = await screen.findByRole("alertdialog", {
      name: "The conversion failed in the media engine",
    });
    expect(within(dialog).queryByRole("button", { name: "Use WebM" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));

    error = { code: "nameConflict", message: "m", detail: "D:\\Videos\\clip.webm" };
    await convert(user);
    dialog = await screen.findByRole("alertdialog", { name: "A file with this name appeared" });
    expect(dialog).toHaveTextContent(
      "“clip.webm” was created by something else after you confirmed",
    );
  });
});

// ----- keyboard ----------------------------------------------------------------------------

describe("Media converter: keyboard", () => {
  it("opens a file, chooses WebM and converts with the keyboard alone", async () => {
    const { calls, user } = setup();
    await user.keyboard("{Control>}o{/Control}");
    await screen.findByRole("region", { name: "File details" });

    await tabTo(user, formatRadio("MP4"));
    await user.keyboard("{ArrowDown}");
    expect(formatRadio("WebM")).toHaveFocus();
    expect(formatRadio("WebM")).toHaveAttribute("aria-checked", "true");

    await ready();
    await tabTo(user, convertButton());
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "clip.webm written" });
    expect(executions(calls)[0].target).toMatchObject({ format: "webm", codec: "vp9" });
  });

  it("does not open a file with Ctrl+O while typing a name", async () => {
    const { calls, user } = setup();
    await open(user);
    await user.click(nameField());
    await user.keyboard("{Control>}o{/Control}");
    expect(calls.filter((c) => c.cmd === "plugin:dialog|open")).toHaveLength(1);
  });
});
