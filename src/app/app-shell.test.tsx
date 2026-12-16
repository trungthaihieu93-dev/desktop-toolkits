import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FlaskConical } from "lucide-react";
import {
  engineAvailable,
  engineChecking,
  engineMissing,
  engineMissingLibrary,
  engines,
  mockTauri,
} from "@/test/tauri";
import { tools, type ToolDefinition } from "@/tools/registry";
import { AppShell } from "./app-shell";

beforeEach(() => {
  window.location.hash = "#/";
});

function sidebar() {
  return screen.getByRole("navigation", { name: "Tools" });
}

describe("AppShell", () => {
  it("shows the catalogue with Multimedia and its three tools on launch", async () => {
    const calls = mockTauri({ engine_status: engineAvailable });
    render(<AppShell />);

    expect(screen.getByRole("heading", { level: 1, name: "Catalogue" })).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "Multimedia" });
    const card = await within(section).findByRole("link", { name: /MP3 Splitter/ });
    expect(card).toHaveTextContent("Split an MP3 into parts without re-encoding.");
    expect(await within(section).findByRole("link", { name: /Video Splitter/ })).toHaveTextContent(
      "Cut a video into parts, losslessly on keyframes or frame-exact.",
    );
    expect(within(section).getByRole("link", { name: /Media Converter/ })).toHaveTextContent(
      "Convert video and audio between formats.",
    );
    expect(calls.map((c) => c.args)).toEqual([{ kind: "audio" }, { kind: "video" }]);
    expect(within(sidebar()).getByRole("link", { name: "Catalogue" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("opens a tool from the catalogue and marks it in the sidebar", async () => {
    mockTauri({ engine_status: engineAvailable });
    const user = userEvent.setup();
    render(<AppShell />);

    const section = screen.getByRole("region", { name: "Multimedia" });
    await user.click(await within(section).findByRole("link", { name: /MP3 Splitter/ }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "MP3 Splitter" }),
    ).toBeInTheDocument();
    expect(within(sidebar()).getByRole("link", { name: "MP3 Splitter" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(sidebar()).getByRole("link", { name: "Catalogue" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("opens a tool from the sidebar and returns to the catalogue", async () => {
    mockTauri({ engine_status: engineAvailable });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(await within(sidebar()).findByRole("link", { name: "MP3 Splitter" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "MP3 Splitter" }),
    ).toBeInTheDocument();

    await user.click(within(sidebar()).getByRole("link", { name: "Catalogue" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Catalogue" })).toBeInTheDocument();
  });

  it("opens a tool with the keyboard alone", async () => {
    mockTauri({ engine_status: engineAvailable });
    const user = userEvent.setup();
    render(<AppShell />);
    const link = await within(sidebar()).findByRole("link", { name: "MP3 Splitter" });

    while (document.activeElement !== link) {
      await user.tab();
    }
    await user.keyboard("{Enter}");

    expect(
      await screen.findByRole("heading", { level: 1, name: "MP3 Splitter" }),
    ).toBeInTheDocument();
  });

  it("renders a tool it was never told about, from the registry data alone", async () => {
    mockTauri({ engine_status: engineAvailable });
    const user = userEvent.setup();
    const testTool: ToolDefinition = {
      id: "test-tool",
      category: "multimedia",
      title: "Test Tool",
      description: "Only exists in this test.",
      icon: FlaskConical,
      engine: null,
      component: () => <p>Test tool content</p>,
    };
    render(<AppShell tools={[...tools, testTool]} />);

    expect(
      within(screen.getByRole("region", { name: "Multimedia" })).getByRole("link", {
        name: /Test Tool/,
      }),
    ).toBeInTheDocument();
    await user.click(within(sidebar()).getByRole("link", { name: "Test Tool" }));
    expect(await screen.findByText("Test tool content")).toBeInTheDocument();
  });

  it("explains a missing media engine and disables tools that need it", async () => {
    mockTauri({ engine_status: engines({ audio: engineMissing }) });
    render(<AppShell />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Media engine unavailable");
    expect(alert).toHaveTextContent("Reinstall the app");
    expect(within(sidebar()).queryByRole("link", { name: "MP3 Splitter" })).not.toBeInTheDocument();
    expect(within(sidebar()).getByText("MP3 Splitter")).toHaveAttribute("aria-disabled", "true");
  });

  it("does not open the MP3 Splitter by its address while the engine is missing", async () => {
    window.location.hash = "#/tools/mp3-splitter";
    mockTauri({ engine_status: engines({ audio: engineMissing }) });
    render(<AppShell />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Media engine unavailable");
    expect(
      screen.queryByRole("button", { name: "Open an MP3 file, or drop one here" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer a tool that needs the engine while the engine is being checked", () => {
    mockTauri({ engine_status: engineChecking });
    render(<AppShell />);

    const section = screen.getByRole("region", { name: "Multimedia" });
    expect(within(section).queryByRole("link", { name: /MP3 Splitter/ })).not.toBeInTheDocument();
    expect(within(section).getByLabelText("Starting the media engine")).toBeInTheDocument();
  });

  it("keeps the MP3 Splitter usable while the video engine is still being checked", async () => {
    mockTauri({ engine_status: engines({ video: engineChecking }) });
    const user = userEvent.setup();
    render(<AppShell />);

    const section = screen.getByRole("region", { name: "Multimedia" });
    const mp3 = await within(section).findByRole("link", { name: /MP3 Splitter/ });
    expect(within(section).queryByRole("link", { name: /Video Splitter/ })).not.toBeInTheDocument();
    expect(within(section).getAllByLabelText("Checking the video engine")).toHaveLength(2);

    await user.click(mp3);
    expect(
      await screen.findByRole("heading", { level: 1, name: "MP3 Splitter" }),
    ).toBeInTheDocument();
  });

  it("shows the video engine's check on a video tool opened by its address", async () => {
    window.location.hash = "#/tools/video-splitter";
    mockTauri({ engine_status: engines({ video: engineChecking }) });
    render(<AppShell />);
    expect(await screen.findByRole("status")).toHaveTextContent("Checking the video engine…");
  });

  it("names a missing system library and keeps the MP3 Splitter working", async () => {
    mockTauri({ engine_status: engines({ video: engineMissingLibrary }) });
    render(<AppShell />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Video engine unavailable");
    expect(alert).toHaveTextContent("It needs the system library libva.so.2, which is missing.");
    expect(alert).toHaveTextContent("Install libva with your package manager");
    expect(alert).toHaveTextContent("The MP3 Splitter still works.");
    expect(alert).not.toHaveTextContent("Reinstall");
    for (const name of ["Video Splitter", "Media Converter"]) {
      expect(within(sidebar()).queryByRole("link", { name })).not.toBeInTheDocument();
      const item = within(sidebar()).getByText(name);
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveAttribute("title", "Unavailable: needs libva.so.2");
    }
    expect(within(sidebar()).getByRole("link", { name: "MP3 Splitter" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Multimedia" })).getByRole("link", {
        name: /MP3 Splitter/,
      }),
    ).toBeInTheDocument();
  });

  it("suggests reinstalling when the video engine is missing", async () => {
    window.location.hash = "#/tools/media-converter";
    mockTauri({ engine_status: engines({ video: engineMissing }) });
    render(<AppShell />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Video engine unavailable");
    expect(alert).toHaveTextContent(
      "The video engine bundled with Desktop Toolkits could not be started. Reinstall the app to restore it.",
    );
    expect(screen.queryByText("This tool is not ready yet.")).not.toBeInTheDocument();
    expect(within(sidebar()).getByRole("link", { name: "MP3 Splitter" })).toBeInTheDocument();
  });

  it("opens a video tool once the video engine is available", async () => {
    mockTauri({ engine_status: engineAvailable });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(await within(sidebar()).findByRole("link", { name: "Media Converter" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Media Converter" }),
    ).toBeInTheDocument();
    await user.click(within(sidebar()).getByRole("link", { name: "Video Splitter" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Video Splitter" }),
    ).toBeInTheDocument();
  });

  it("falls back to the catalogue for an unknown tool", () => {
    window.location.hash = "#/tools/no-such-tool";
    mockTauri({ engine_status: engineAvailable });
    render(<AppShell />);
    expect(screen.getByRole("heading", { level: 1, name: "Catalogue" })).toBeInTheDocument();
  });
});
