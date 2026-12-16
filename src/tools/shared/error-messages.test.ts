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
  "timedOut",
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

  it("explains the video tools' errors, with Rust's reason where it is specific", () => {
    const library = messageFor({
      code: "engineDependencyMissing",
      message: "The media engine needs the system library libva.so.2.",
      detail: "libva.so.2",
    });
    expect(library.description).toContain("libva.so.2");
    expect(library.description).not.toContain("Reinstall");
    const encoder = messageFor({
      code: "encoderUnavailable",
      message: "No H.264 encoder on this computer",
      detail: null,
    });
    expect(encoder.description).toBe("No H.264 encoder on this computer");
    const frames = messageFor({ code: "frameTableNotReady", message: "", detail: null });
    expect(frames.title).toBe("The video is not ready");
    for (const code of ["diskFull", "wouldOverwriteSource", "notMedia"] as const) {
      expect(messageFor({ code, message: "", detail: null }).description.length).toBeGreaterThan(
        10,
      );
    }
  });

  it("takes a tool's own wording for some codes", () => {
    const overrides = {
      engineFailed: { title: "The split failed in the media engine", description: "Try again." },
    };
    expect(messageFor({ code: "engineFailed", message: "", detail: null }, overrides).title).toBe(
      "The split failed in the media engine",
    );
    expect(messageFor({ code: "diskFull", message: "", detail: null }, overrides).title).toBe(
      "The disk is full",
    );
  });
});
