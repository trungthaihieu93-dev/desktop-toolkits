import type { ErrorCode } from "@/lib/ipc";
import { messageFor } from "./error-messages";

const ALL_CODES: ErrorCode[] = [
  "fileNotFound",
  "notMp3",
  "engineUnavailable",
  "engineFailed",
  "folderNotWritable",
  "wouldOverwriteSource",
  "nameConflict",
  "invalidTemplate",
  "invalidMarkers",
  "invalidSettings",
  "invalidArgument",
  "cancelled",
  "internal",
];

describe("messageFor", () => {
  it("has a specific title and next step for every error code", () => {
    const titles = new Set<string>();
    for (const code of ALL_CODES) {
      const m = messageFor({ code, message: "a specific reason from Rust", detail: null });
      expect(m.title.length).toBeGreaterThan(3);
      expect(m.description.length).toBeGreaterThan(10);
      titles.add(m.title);
    }
    expect(titles.size).toBeGreaterThanOrEqual(11);
  });

  it("uses the spec's titles for user-facing failures", () => {
    const title = (code: ErrorCode) => messageFor({ code, message: "", detail: null }).title;
    expect(title("fileNotFound")).toBe("File not found");
    expect(title("notMp3")).toBe("Not an MP3 file");
    expect(title("wouldOverwriteSource")).toBe("This would overwrite the source file");
    expect(title("nameConflict")).toBe("A file with this name appeared");
  });

  it("shows the specific reason for validation errors", () => {
    const m = messageFor({
      code: "invalidTemplate",
      message: "unknown token {genre}",
      detail: null,
    });
    expect(m.description).toBe("unknown token {genre}");
  });
});
