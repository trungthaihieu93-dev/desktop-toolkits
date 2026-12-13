import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AudioInfo } from "@/lib/ipc";
import { mockTauri } from "@/test/tauri";
import { Mp3SplitterPage } from "./mp3-splitter-page";

const concert: AudioInfo = {
  path: "C:\\Music\\Live\\concert.mp3",
  durationSecs: 4_361,
  frameCount: 166_950,
  sampleRate: 44_100,
  samplesPerFrame: 1152,
  mpegVersion: "1",
  channelLayout: "stereo",
  bitrateKbps: 320,
  tags: { title: "Harbour Session", artist: "Night Owls", album: "Live at the Harbour" },
  hasCoverArt: true,
};

describe("MP3 splitter: opening a file", () => {
  it("shows the details of the chosen file", async () => {
    const calls = mockTauri({
      "plugin:dialog|open": () => concert.path,
      probe_audio: () => concert,
    });
    const user = userEvent.setup();
    render(<Mp3SplitterPage />);

    await user.click(screen.getByRole("button", { name: "Open file…" }));

    const details = await screen.findByRole("region", { name: "File details" });
    expect(details).toHaveTextContent("concert.mp3");
    expect(details).toHaveTextContent(
      "1:12:41 · 44.1 kHz · 320 kb/s · Stereo · Night Owls — Live at the Harbour",
    );
    expect(details).toHaveTextContent("Has cover art");
    expect(within(details).getByText("Title: Harbour Session")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "probe_audio")?.args).toEqual({ path: concert.path });
  });

  it("explains a file that is not an MP3 and keeps the previous file", async () => {
    let next: "ok" | "bad" = "ok";
    mockTauri({
      "plugin:dialog|open": () => (next === "ok" ? concert.path : "C:\\notes.mp3"),
      probe_audio: () => {
        if (next === "bad")
          throw { code: "notMp3", message: "The file does not contain MP3 audio.", detail: null };
        return concert;
      },
    });
    const user = userEvent.setup();
    render(<Mp3SplitterPage />);
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    await screen.findByRole("region", { name: "File details" });

    next = "bad";
    await user.click(screen.getByRole("button", { name: "Open file…" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Not an MP3 file");
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("concert.mp3");
  });

  it("does nothing when the dialog is cancelled", async () => {
    const calls = mockTauri({ "plugin:dialog|open": () => null });
    const user = userEvent.setup();
    render(<Mp3SplitterPage />);
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    expect(calls.some((c) => c.cmd === "probe_audio")).toBe(false);
    expect(screen.getByText("Open an MP3 file to see its details.")).toBeInTheDocument();
  });

  it("ignores a late result for a file that was replaced", async () => {
    let resolveFirst: (info: AudioInfo) => void = () => {};
    const second = { ...concert, path: "C:\\Music\\second.mp3" };
    let picks = 0;
    mockTauri({
      "plugin:dialog|open": () => (++picks === 1 ? concert.path : second.path),
      probe_audio: (args) =>
        args.path === concert.path
          ? new Promise<AudioInfo>((resolve) => {
              resolveFirst = resolve;
            })
          : second,
    });
    const user = userEvent.setup();
    render(<Mp3SplitterPage />);

    await user.click(screen.getByRole("button", { name: "Open file…" }));
    await user.click(screen.getByRole("button", { name: "Open file…" }));
    expect(await screen.findByRole("region", { name: "File details" })).toHaveTextContent(
      "second.mp3",
    );

    resolveFirst(concert);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole("region", { name: "File details" })).toHaveTextContent("second.mp3");
  });
});
