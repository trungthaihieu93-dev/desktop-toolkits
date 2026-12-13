import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AudioInfo, PlanView, SplitResult } from "@/lib/ipc";
import type { FileDropEvent } from "@/lib/ipc/system";
import { mockTauri } from "@/test/tauri";
import { Mp3SplitterPage } from "./mp3-splitter-page";
import type { WaveformCallbacks, WaveformHandle } from "./waveform-adapter";

// ----- test doubles ------------------------------------------------------------------------

const waveform = vi.hoisted(() => ({
  time: 0,
  callbacks: null as WaveformCallbacks | null,
  handle: null as unknown as WaveformHandle,
}));

vi.mock("./waveform-adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./waveform-adapter")>();
  return {
    ...actual,
    createWaveform: vi.fn(
      (_container: HTMLElement, _source: unknown, callbacks: WaveformCallbacks) => {
        waveform.callbacks = callbacks;
        waveform.handle = {
          setMarkers: vi.fn(),
          highlight: vi.fn(),
          playPause: vi.fn(),
          playRange: vi.fn(),
          seek: vi.fn(),
          zoom: vi.fn(),
          currentTime: () => waveform.time,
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
    audioUrl: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
    onFileDrop: (handler: (e: FileDropEvent) => void) => {
      drops.handler = handler;
      return Promise.resolve(() => {});
    },
  };
});

// ----- fixtures ----------------------------------------------------------------------------

const FRAME = 1152 / 44_100;
const concert: AudioInfo = {
  path: "C:\\Music\\Live\\concert.mp3",
  durationSecs: 1_000 * FRAME,
  frameCount: 1_000,
  sampleRate: 44_100,
  samplesPerFrame: 1152,
  mpegVersion: "1",
  channelLayout: "stereo",
  bitrateKbps: 128,
  tags: { title: "Harbour Session", artist: "Night Owls", album: "Live" },
  hasCoverArt: true,
};

function planFor(markers: number[]): PlanView {
  const bounds = [0, ...markers, concert.durationSecs];
  return {
    segments: bounds.slice(1).map((end, i) => ({
      index: i + 1,
      startSecs: bounds[i],
      endSecs: end,
      fileName: `concert - ${String(i + 1).padStart(2, "0")}.mp3`,
    })),
    conflicts: [],
  };
}

type Handlers = Parameters<typeof mockTauri>[0];

function setup(extra: Handlers = {}) {
  const calls = mockTauri({
    "plugin:dialog|open": () => concert.path,
    probe_audio: () => concert,
    compute_peaks: () => ({ peaks: [0.2, 0.8, 0.4], secondsPerPeak: 1 }),
    build_split_plan: (args) => planFor((args.request as { markers: number[] }).markers),
    cancel_job: () => null,
    ...extra,
  });
  const user = userEvent.setup();
  render(<Mp3SplitterPage />);
  return { calls, user };
}

async function openConcert(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Open an MP3 file, or drop one here" }));
  await screen.findByRole("region", { name: "File details" });
  await waitFor(() => expect(waveform.callbacks).not.toBeNull());
}

async function addMarkerAt(user: ReturnType<typeof userEvent.setup>, frame: number) {
  waveform.time = frame * FRAME;
  (document.activeElement as HTMLElement | null)?.blur();
  await user.keyboard("m");
}

const splitButton = () => screen.getByRole("button", { name: /^Split into/ });

beforeEach(() => {
  waveform.time = 0;
  waveform.callbacks = null;
  drops.handler = null;
});

// ----- tests -------------------------------------------------------------------------------

describe("MP3 splitter", () => {
  it("opens a file and shows its details, its waveform and one segment", async () => {
    const { calls, user } = setup();
    await openConcert(user);

    const details = screen.getByRole("region", { name: "File details" });
    expect(details).toHaveTextContent("concert.mp3");
    expect(details).toHaveTextContent("44.1 kHz · 128 kb/s · Stereo · Night Owls — Live");
    expect(details).toHaveTextContent("Has cover art");
    expect(calls.find((c) => c.cmd === "compute_peaks")?.args).toMatchObject({
      path: concert.path,
    });
    const rows = within(screen.getByRole("table", { name: "Segments" })).getAllByRole("row");
    expect(rows).toHaveLength(2); // header + one segment
    expect(splitButton()).toBeDisabled();
    expect(screen.getByText("Add at least one marker.")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      "Cuts land on MP3 frames, about 26 ms apart",
    );
  });

  it("adds a marker at the playhead with M, previews the names and splits", async () => {
    const result: SplitResult = {
      status: "completed",
      written: ["C:\\Music\\Live\\concert - 01.mp3", "C:\\Music\\Live\\concert - 02.mp3"],
      conflicts: [],
      error: null,
    };
    const { calls, user } = setup({
      execute_split: () => result,
      "plugin:opener|reveal_item_in_dir": () => null,
    });
    await openConcert(user);
    await addMarkerAt(user, 300.4);

    const preview = await screen.findByRole("list", { name: "File name preview" });
    await waitFor(() => expect(preview).toHaveTextContent("concert - 02.mp3"));
    await waitFor(() => expect(splitButton()).toBeEnabled());
    expect(splitButton()).toHaveTextContent("Split into 2 files");

    await user.click(splitButton());
    const dialog = await screen.findByRole("dialog", { name: "2 files written" });
    expect(dialog).toHaveTextContent("concert - 01.mp3");
    const split = calls.find((c) => c.cmd === "execute_split")?.args;
    expect(split?.request).toMatchObject({
      path: concert.path,
      markers: [300 * FRAME],
      template: "{name} - {index:02}",
      outputDir: "C:\\Music\\Live",
      confirmedOverwrites: [],
    });

    await user.click(within(dialog).getByRole("button", { name: "Open folder" }));
    expect(calls.find((c) => c.cmd === "plugin:opener|reveal_item_in_dir")?.args).toMatchObject({
      paths: [result.written[0]],
    });
  });

  it("asks before replacing existing files and passes only the confirmed names", async () => {
    let attempt = 0;
    const { calls, user } = setup({
      execute_split: () =>
        ++attempt === 1
          ? { status: "conflicts", written: [], conflicts: ["concert - 02.mp3"], error: null }
          : { status: "completed", written: ["a", "b"], conflicts: [], error: null },
    });
    await openConcert(user);
    await addMarkerAt(user, 300);
    await waitFor(() => expect(splitButton()).toBeEnabled());
    await user.click(splitButton());

    const dialog = await screen.findByRole("alertdialog", { name: "Replace 1 existing file?" });
    expect(dialog).toHaveTextContent("concert - 02.mp3");
    await user.click(within(dialog).getByRole("button", { name: "Replace 1 file" }));

    await screen.findByRole("dialog", { name: "2 files written" });
    const splits = calls.filter((c) => c.cmd === "execute_split");
    expect(
      (splits[1].args.request as { confirmedOverwrites: string[] }).confirmedOverwrites,
    ).toEqual(["concert - 02.mp3"]);
  });

  it("going back from the conflict prompt writes nothing", async () => {
    const { calls, user } = setup({
      execute_split: () => ({
        status: "conflicts",
        written: [],
        conflicts: ["x.mp3"],
        error: null,
      }),
    });
    await openConcert(user);
    await addMarkerAt(user, 300);
    await waitFor(() => expect(splitButton()).toBeEnabled());
    await user.click(splitButton());
    await user.click(await screen.findByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls.filter((c) => c.cmd === "execute_split")).toHaveLength(1);
  });

  it("suggests markers from silence and blocks the split until they are reviewed", async () => {
    const { calls, user } = setup({
      detect_silence: () => ({ spans: [], markers: [100 * FRAME, 600 * FRAME] }),
    });
    await openConcert(user);
    await user.click(screen.getByRole("tab", { name: "Silence" }));
    expect(screen.getByLabelText("Silence threshold in decibels")).toHaveValue(-50);
    expect(screen.getByLabelText("Minimum silence in seconds")).toHaveValue(1.5);
    await user.click(screen.getByRole("button", { name: "Detect silence" }));

    expect(await screen.findByText("2 markers suggested")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "detect_silence")?.args).toMatchObject({
      options: { thresholdDb: -50, minDurationSecs: 1.5 },
    });
    expect(screen.getAllByText("Suggested").length).toBeGreaterThan(0);
    expect(screen.getByText("Accept or discard the suggested markers first.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Accept all" }));
    await waitFor(() => expect(splitButton()).toBeEnabled());
    expect(splitButton()).toHaveTextContent("Split into 3 files");
  });

  it("asks before generated markers replace existing ones", async () => {
    const { calls, user } = setup({
      generate_markers: () => [200 * FRAME, 400 * FRAME, 800 * FRAME],
    });
    await openConcert(user);
    await addMarkerAt(user, 300);
    await user.click(screen.getByRole("tab", { name: "Interval" }));
    await user.click(screen.getByRole("radio", { name: "Equal parts" }));
    await user.clear(screen.getByLabelText("Number of parts"));
    await user.type(screen.getByLabelText("Number of parts"), "4");
    await user.click(screen.getByRole("button", { name: "Generate markers" }));

    const confirm = await screen.findByRole("dialog", { name: "Replace 1 marker?" });
    await user.click(within(confirm).getByRole("button", { name: "Replace markers" }));
    await waitFor(() => expect(splitButton()).toHaveTextContent("Split into 4 files"));
    expect(calls.find((c) => c.cmd === "generate_markers")?.args).toEqual({
      durationSecs: concert.durationSecs,
      request: { kind: "equalParts", parts: 4 },
    });
  });

  it("opens nothing when several files are dropped, and says one file at a time", async () => {
    const { calls } = setup();
    await waitFor(() => expect(drops.handler).not.toBeNull());
    drops.handler?.({ kind: "drop", paths: ["C:\\a.mp3", "C:\\b.mp3"] });

    expect(await screen.findByRole("alert")).toHaveTextContent("Drop one file at a time.");
    expect(calls.some((c) => c.cmd === "probe_audio")).toBe(false);
  });

  it("asks before a dropped file replaces one that has markers", async () => {
    const { calls, user } = setup();
    await openConcert(user);
    await addMarkerAt(user, 300);
    drops.handler?.({ kind: "drop", paths: ["C:\\Music\\other.mp3"] });

    const confirm = await screen.findByRole("dialog", { name: "Open another file?" });
    expect(confirm).toHaveTextContent("The markers on concert.mp3 will be discarded.");
    await user.click(within(confirm).getByRole("button", { name: "Keep current file" }));
    expect(calls.filter((c) => c.cmd === "probe_audio")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("concert.mp3");
  });

  it("moves the selected marker by one frame with the arrow keys and deletes it", async () => {
    const { user } = setup();
    await openConcert(user);
    await addMarkerAt(user, 300);
    const table = screen.getByRole("table", { name: "Segments" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    const firstEnd = () => within(table).getAllByRole("row")[1].getAttribute("aria-label");
    const before = firstEnd();

    await user.keyboard("{ArrowRight}");
    expect(firstEnd()).not.toBe(before);
    await user.keyboard("{Delete}");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
  });

  it("cancels a running split and lists the files written", async () => {
    let finish: (r: SplitResult) => void = () => {};
    const { user } = setup({
      execute_split: () => new Promise<SplitResult>((resolve) => (finish = resolve)),
      cancel_job: () => {
        finish({
          status: "cancelled",
          written: ["C:\\Music\\Live\\concert - 01.mp3"],
          conflicts: [],
          error: null,
        });
        return null;
      },
    });
    await openConcert(user);
    await addMarkerAt(user, 300);
    await waitFor(() => expect(splitButton()).toBeEnabled());
    await user.click(splitButton());

    const progress = await screen.findByRole("dialog", { name: "Splitting concert.mp3" });
    await user.click(within(progress).getByRole("button", { name: "Cancel" }));
    const result = await screen.findByRole("dialog", { name: "Split cancelled" });
    expect(result).toHaveTextContent("1 file was written. No partial file was left.");
    expect(result).toHaveTextContent("concert - 01.mp3");
  });

  it("explains a failed split with the specific message", async () => {
    const { user } = setup({
      execute_split: () => ({
        status: "failed",
        written: ["C:\\Music\\Live\\concert - 01.mp3"],
        conflicts: [],
        error: { code: "nameConflict", message: "m", detail: "C:\\Music\\Live\\concert - 02.mp3" },
      }),
    });
    await openConcert(user);
    await addMarkerAt(user, 300);
    await waitFor(() => expect(splitButton()).toBeEnabled());
    await user.click(splitButton());

    const result = await screen.findByRole("dialog", { name: "A file with this name appeared" });
    expect(result).toHaveTextContent("1 file was written.");
  });

  it("marks an invalid template and blocks the split", async () => {
    const { user } = setup({
      build_split_plan: (args) => {
        const request = args.request as { template: string; markers: number[] };
        if (request.template.includes("{genre}")) {
          throw {
            code: "invalidTemplate",
            message: "unknown token {genre}; use one of: {name}",
            detail: null,
          };
        }
        return planFor(request.markers);
      },
    });
    await openConcert(user);
    await addMarkerAt(user, 300);
    const template = screen.getByLabelText("File name template");
    await user.clear(template);
    await user.type(template, "{{name} {{genre}");

    expect(await screen.findByText(/unknown token \{genre\}/)).toBeInTheDocument();
    expect(template).toHaveAttribute("aria-invalid", "true");
    expect(splitButton()).toBeDisabled();
  });

  it("keeps the open file when a non-MP3 is chosen", async () => {
    let bad = false;
    const { user } = setup({
      probe_audio: () => {
        if (bad)
          throw { code: "notMp3", message: "The file does not contain MP3 audio.", detail: null };
        return concert;
      },
    });
    await openConcert(user);
    bad = true;
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not an MP3 file");
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("concert.mp3");
  });
});
