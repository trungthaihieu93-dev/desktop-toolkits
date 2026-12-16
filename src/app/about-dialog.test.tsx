import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { engineAvailable, mockTauri } from "@/test/tauri";
import { AppShell } from "./app-shell";
import {
  AUDIO_ENGINE_SOURCE_URL,
  FFMPEG_VERSION,
  VIDEO_ENGINE_SOURCE_URL,
  VIDEO_LIBRARIES,
} from "./third-party";

beforeEach(() => {
  window.location.hash = "#/";
});

describe("About dialog", () => {
  it("shows the version, the FFmpeg credit, the licences and a source link per engine", async () => {
    const calls = mockTauri({
      engine_status: engineAvailable,
      "plugin:app|version": () => "0.1.0",
      "plugin:opener|open_url": () => null,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(screen.getByRole("button", { name: "About Desktop Toolkits" }));
    const dialog = await screen.findByRole("dialog", { name: "About Desktop Toolkits" });

    expect(await within(dialog).findByText("Version 0.1.0")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(`FFmpeg ${FFMPEG_VERSION}`);
    expect(dialog).toHaveTextContent("GNU Lesser General Public License version 2.1 or later");
    const licence = within(dialog).getByRole("region", {
      name: "GNU Lesser General Public License text",
    });
    expect(licence).toHaveTextContent("GNU LESSER GENERAL PUBLIC LICENSE");

    await user.click(within(dialog).getByRole("button", { name: "Source of the audio engine" }));
    await user.click(within(dialog).getByRole("button", { name: "Source of the video engine" }));
    const opened = calls.filter((c) => c.cmd === "plugin:opener|open_url").map((c) => c.args);
    expect(opened).toMatchObject([
      { url: AUDIO_ENGINE_SOURCE_URL },
      { url: VIDEO_ENGINE_SOURCE_URL },
    ]);

    const libraries = within(dialog).getByRole("list", { name: "Libraries in the video engine" });
    for (const name of ["libvpx", "SVT-AV1", "dav1d", "Opus", "LAME"]) {
      expect(libraries).toHaveTextContent(name);
    }
    const texts = within(dialog).getByRole("region", {
      name: "Licences of the video engine's libraries",
    });
    expect(texts).toHaveTextContent("Alliance for Open Media Patent License 1.0");
    expect(texts).toHaveTextContent("GNU LIBRARY GENERAL PUBLIC LICENSE");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("links each engine to the release that holds its exact sources", () => {
    expect(FFMPEG_VERSION).toMatch(/^\d+\.\d+/);
    expect(AUDIO_ENGINE_SOURCE_URL).toMatch(
      new RegExp(`^https://github\\.com/[^/]+/[^/]+/releases/tag/ffmpeg-${FFMPEG_VERSION}-\\d+$`),
    );
    expect(VIDEO_ENGINE_SOURCE_URL).toMatch(
      new RegExp(`/releases/tag/ffmpeg-video-${FFMPEG_VERSION}-\\d+$`),
    );
    for (const library of VIDEO_LIBRARIES) {
      expect(library.version).toMatch(/^\d+(\.\d+)+$/);
      expect(library.text.length).toBeGreaterThan(200);
    }
  });
});
