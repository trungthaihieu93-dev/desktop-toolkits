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
  workFolderWith,
} from "../helpers/app.ts";
import { probe, videoPackets } from "../helpers/media.ts";
import { markEqualParts, partTimes, waitForTimeline } from "../helpers/video.ts";

const FRAME_SECS = 1 / 25;

describe("Video splitter: precise cut", () => {
  it("re-encodes each part so it starts within one frame of its marker", async () => {
    // VP9 re-encodes with the bundled libvpx, so no operating-system encoder is involved.
    const { dir, file } = workFolderWith("video/vp9-opus.webm");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");
    await waitForTimeline();

    await $("[role='radiogroup'][aria-label='Cut']").$("button=Precise").click();
    // Thirds of 10 s fall on frames 83 and 167, neither of them a keyframe.
    await markEqualParts(3);
    await waitForSplitReady(30_000);
    await expect($("p*=with the VP9 encoder (libvpx-vp9)")).toBeDisplayed();
    const parts = await partTimes();
    expect(parts.map((p) => p.start)).toEqual([0, 3.32, 6.68]);

    await (await splitButton()).click();
    const result = await $("h2*=files written");
    await result.waitForDisplayed({ timeout: 120_000 });
    await expect(result).toHaveText("3 files written");

    const written = outputsIn(dir, file, ".webm");
    expect(written).toEqual(["vp9-opus - 01.webm", "vp9-opus - 02.webm", "vp9-opus - 03.webm"]);
    written.forEach((name, i) => {
      const part = path.join(dir, name);
      const info = probe(part);
      expect(info.demuxer).toContain("webm");
      expect(info.video).toBe("vp9");
      expect(info.audio).toEqual(["opus"]);
      // A part whose video starts within a frame of zero and holds the frames up to the next
      // marker starts on its own marker's frame: one frame off adds or drops one at an end.
      const packets = videoPackets(part);
      expect(packets[0].key).toBe(true);
      expect(Math.min(...packets.map((p) => p.pts))).toBeLessThanOrEqual(FRAME_SECS + 1e-3);
      const planned = Math.round((parts[i].end - parts[i].start) / FRAME_SECS);
      expect(Math.abs(packets.length - planned)).toBeLessThanOrEqual(1);
    });
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });
});
