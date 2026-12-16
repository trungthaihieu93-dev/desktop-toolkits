import path from "node:path";
import { $, expect } from "@wdio/globals";
import {
  convertAndWait,
  cspViolations,
  openFile,
  openTool,
  option,
  outputsIn,
  tempFilesIn,
  workFolderWith,
} from "../helpers/app.ts";
import { probe, videoPackets } from "../helpers/media.ts";

describe("Media converter: video", () => {
  it("converts a WebM to VP9 WebM at the source's size", async () => {
    const { dir, file } = workFolderWith("video/vp9-opus.webm");
    await openTool("media-converter");
    await openFile(file, "media-converter");

    await option("Format", "WebM").click();
    await expect(option("Video codec", "VP9")).toHaveAttribute("aria-checked", "true");
    // A 180p source is never upscaled.
    await expect(option("Resolution", "720p")).toHaveAttribute("aria-disabled", "true");
    await expect(option("Resolution", "Same as source")).toHaveAttribute("aria-checked", "true");

    expect(await convertAndWait()).toBe("vp9-opus (converted).webm written");
    const output = path.join(dir, "vp9-opus (converted).webm");
    expect(outputsIn(dir, file, ".webm")).toEqual([path.basename(output)]);
    const info = probe(output);
    expect(info.demuxer).toContain("webm");
    expect(info.video).toBe("vp9");
    expect(info.audio).toEqual(["opus"]);
    expect(Math.abs((info.durationSecs ?? 0) - 10)).toBeLessThan(0.1);
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });

  it("offers a lossless remux from MKV to MP4 without choosing it, and copies the streams", async () => {
    const { dir, file } = workFolderWith("video/h264-bframes.mkv");
    await openTool("media-converter");
    await openFile(file, "media-converter");

    const remux = await option("Format", "Remux to MP4");
    await remux.waitForDisplayed({ timeout: 30_000 });
    await expect(remux).toHaveText(expect.stringContaining("Lossless, instant"));
    await expect(remux).toHaveAttribute("aria-checked", "false");
    await remux.click();
    await expect($("p*=copies the H.264 video and AAC audio unchanged")).toBeDisplayed();

    expect(await convertAndWait()).toBe("h264-bframes.mp4 written");
    const output = path.join(dir, "h264-bframes.mp4");
    const info = probe(output);
    expect(info.demuxer).toContain("mp4");
    expect(info.video).toBe("h264");
    expect(info.audio).toEqual(["aac"]);
    // A remux copies every video packet unchanged.
    const crcs = (f: string) => videoPackets(f).map((p) => p.crc);
    expect(crcs(output)).toEqual(crcs(file));
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });
});
