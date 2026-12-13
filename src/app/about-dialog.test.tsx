import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { engineAvailable, mockTauri } from "@/test/tauri";
import { AppShell } from "./app-shell";
import { FFMPEG_SOURCE_URL, FFMPEG_VERSION } from "./third-party";

beforeEach(() => {
  window.location.hash = "#/";
});

describe("About dialog", () => {
  it("shows the version, the FFmpeg credit, its licence text and a source link", async () => {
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

    await user.click(
      within(dialog).getByRole("button", { name: "FFmpeg source code for this version" }),
    );
    expect(calls.find((c) => c.cmd === "plugin:opener|open_url")?.args).toMatchObject({
      url: FFMPEG_SOURCE_URL,
    });

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reads FFmpeg's version and source from the sidecar pin file", () => {
    expect(FFMPEG_VERSION).toMatch(/^\d+\.\d+/);
    expect(FFMPEG_SOURCE_URL).toBe(`https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz`);
  });
});
