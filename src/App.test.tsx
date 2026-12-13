import { render, screen } from "@testing-library/react";
import App from "./App";

describe("App", () => {
  it("shows the product name as the main heading", () => {
    render(<App />);

    expect(screen.getByRole("heading", { level: 1, name: "Desktop Toolkits" })).toBeInTheDocument();
  });
});
