import { render, screen } from "@testing-library/react";
import { engineAvailable, mockTauri } from "@/test/tauri";
import App from "./App";

describe("App", () => {
  it("starts on the catalogue", () => {
    window.location.hash = "#/";
    mockTauri({ engine_status: engineAvailable });
    render(<App />);

    expect(screen.getByRole("heading", { level: 1, name: "Catalogue" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Tools" })).toHaveTextContent("Desktop Toolkits");
  });
});
