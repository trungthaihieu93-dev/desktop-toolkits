import path from "node:path";
import { expect } from "@wdio/globals";
import {
  convertAndWait,
  cspViolations,
  openFile,
  openTool,
  option,
  tempFilesIn,
  withText,
  workFolderWith,
} from "../helpers/app.ts";
import { probe } from "../helpers/media.ts";

describe("Media converter: audio", () => {
  it("extracts the soundtrack of a video as Opus", async () => {
    const { dir, file } = workFolderWith("video/vp9-opus.webm");
    await openTool("media-converter");
    await openFile(file, "media-converter");

    await option("Output", "Audio only").click();
    await option("Format", "Opus").click();
    expect(await convertAndWait()).toBe("vp9-opus.opus written");

    const info = probe(path.join(dir, "vp9-opus.opus"));
    expect(info.demuxer).toBe("ogg");
    expect(info.video).toBeNull();
    expect(info.audio).toEqual(["opus"]);
    expect(Math.abs((info.durationSecs ?? 0) - 10)).toBeLessThan(0.1);
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });

  it("converts a tagged FLAC with cover art to MP3, keeping both", async () => {
    const { dir, file } = workFolderWith("video/tagged-cover.flac");
    await openTool("media-converter");
    await openFile(file, "media-converter");

    // An audio file is offered audio formats only, MP3 first.
    await expect(option("Output", "Video")).toHaveAttribute("aria-disabled", "true");
    await expect(option("Format", "MP3")).toHaveAttribute("aria-checked", "true");
    await expect(withText("Keeps tags and cover art.")).toBeDisplayed();
    expect(await convertAndWait()).toBe("tagged-cover.mp3 written");

    const info = probe(path.join(dir, "tagged-cover.mp3"));
    expect(info.demuxer).toBe("mp3");
    expect(info.audio).toEqual(["mp3"]);
    expect(info.coverArt).toBe(true);
    expect(info.title).toBe("Harbour Session");
    expect(Math.abs((info.durationSecs ?? 0) - 3)).toBeLessThan(0.1);
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });
});
