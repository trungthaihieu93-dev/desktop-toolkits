import { hrefFor, parseHash } from "./router";

describe("hash routes", () => {
  it("parses the catalogue and tool routes", () => {
    expect(parseHash("")).toEqual({ kind: "catalogue" });
    expect(parseHash("#/")).toEqual({ kind: "catalogue" });
    expect(parseHash("#/tools/mp3-splitter")).toEqual({ kind: "tool", toolId: "mp3-splitter" });
  });

  it("treats anything else as the catalogue", () => {
    expect(parseHash("#/tools/")).toEqual({ kind: "catalogue" });
    expect(parseHash("#/tools/../etc")).toEqual({ kind: "catalogue" });
    expect(parseHash("#/elsewhere")).toEqual({ kind: "catalogue" });
  });

  it("builds links that parse back to the same route", () => {
    for (const route of [
      { kind: "catalogue" } as const,
      { kind: "tool", toolId: "mp3-splitter" } as const,
    ]) {
      expect(parseHash(hrefFor(route))).toEqual(route);
    }
  });
});
