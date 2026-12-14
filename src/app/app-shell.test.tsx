import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FlaskConical } from "lucide-react";
import { engineAvailable, engineMissing, mockTauri } from "@/test/tauri";
import { tools, type ToolDefinition } from "@/tools/registry";
import { AppShell } from "./app-shell";

beforeEach(() => {
  window.location.hash = "#/";
});

function sidebar() {
  return screen.getByRole("navigation", { name: "Tools" });
}

describe("AppShell", () => {
  it("shows the catalogue with Multimedia and the MP3 Splitter on launch", async () => {
    mockTauri({ engine_status: engineAvailable });
    render(<AppShell />);

    expect(screen.getByRole("heading", { level: 1, name: "Catalogue" })).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "Multimedia" });
    const card = await within(section).findByRole("link", { name: /MP3 Splitter/ });
    expect(card).toHaveTextContent("Split an MP3 into parts without re-encoding.");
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
      needsEngine: false,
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
    mockTauri({ engine_status: engineMissing });
    render(<AppShell />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Media engine unavailable");
    expect(alert).toHaveTextContent("Reinstall the app");
    expect(within(sidebar()).queryByRole("link", { name: "MP3 Splitter" })).not.toBeInTheDocument();
    expect(within(sidebar()).getByText("MP3 Splitter")).toHaveAttribute("aria-disabled", "true");
  });

  it("does not open the MP3 Splitter by its address while the engine is missing", async () => {
    window.location.hash = "#/tools/mp3-splitter";
    mockTauri({ engine_status: engineMissing });
    render(<AppShell />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Media engine unavailable");
    expect(
      screen.queryByRole("button", { name: "Open an MP3 file, or drop one here" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer a tool that needs the engine while the engine is being checked", () => {
    mockTauri({ engine_status: () => new Promise(() => {}) });
    render(<AppShell />);

    const section = screen.getByRole("region", { name: "Multimedia" });
    expect(within(section).queryByRole("link", { name: /MP3 Splitter/ })).not.toBeInTheDocument();
    expect(within(section).getByLabelText("Starting the media engine")).toBeInTheDocument();
  });

  it("falls back to the catalogue for an unknown tool", () => {
    window.location.hash = "#/tools/no-such-tool";
    mockTauri({ engine_status: engineAvailable });
    render(<AppShell />);
    expect(screen.getByRole("heading", { level: 1, name: "Catalogue" })).toBeInTheDocument();
  });
});
