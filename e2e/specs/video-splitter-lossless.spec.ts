import path from "node:path";
import { $, expect } from "@wdio/globals";
import {
  cspViolations,
  openFile,
  openTool,
  outputsIn,
  splitButton,
  tempFilesIn,
  waitForSplitReady,
  withText,
  workFolderWith,
} from "../helpers/app.ts";
import { probe, videoPackets } from "../helpers/media.ts";
import { markEqualParts, partTimes, waitForTimeline } from "../helpers/video.ts";

describe("Video splitter: lossless cut", () => {
  it("cuts on the keyframes before the markers, shows the shift and keeps the container", async () => {
    // H.264 with B-frames in MP4, a keyframe every second. Cutting needs no playback, so this runs
    // whether or not the webview plays H.264.
    const { dir, file } = workFolderWith("video/h264-bframes.mp4");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");
    await waitForTimeline();

    // Equal thirds of 4 s put the markers at 1.32 s and 2.68 s, between keyframes.
    await markEqualParts(3);
    await waitForSplitReady(30_000);
    await expect(splitButton()).toHaveText("Split into 3 files");
    await expect(
      withText("so 2 cuts move earlier, by up to 0.68 s. Parts stay MP4."),
    ).toBeDisplayed();
    const parts = await partTimes();
    expect(parts.map((p) => p.start)).toEqual([0, 1, 2]);

    await (await splitButton()).click();
    const result = await $("h2*=files written");
    await result.waitForDisplayed({ timeout: 60_000 });
    await expect(result).toHaveText("3 files written");

    const written = outputsIn(dir, file, ".mp4");
    expect(written).toEqual([
      "h264-bframes - 01.mp4",
      "h264-bframes - 02.mp4",
      "h264-bframes - 03.mp4",
    ]);
    const source = videoPackets(file);
    written.forEach((name, i) => {
      const part = path.join(dir, name);
      const info = probe(part);
      expect(info.demuxer).toContain("mp4");
      expect(info.video).toBe("h264");
      expect(info.audio).toEqual(["aac"]);
      // Each part opens with the very keyframe the screen named, byte for byte.
      const keyframe = source.find((p) => Math.abs(p.pts - parts[i].start) < 1e-3);
      expect(keyframe?.key).toBe(true);
      const packets = videoPackets(part);
      expect(packets[0].crc).toBe(keyframe?.crc);
      const planned = Math.round((parts[i].end - parts[i].start) * 25);
      expect(Math.abs(packets.length - planned)).toBeLessThanOrEqual(2);
    });
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });
});
