import { expect } from "@wdio/globals";
import { formatMillis } from "../../src/lib/format.ts";
import { frameAtMediaTime, originFrom } from "../../src/tools/video-splitter/media-time.ts";
import { cspViolations, openFile, openTool, workFolderWith } from "../helpers/app.ts";
import {
  frameTableOf,
  playMutedFor,
  positionLabel,
  presentedAfter,
  stepWithButtons,
  waitForLoadedData,
  waitForPreview,
  waitForTimeline,
  watchPresentedFrames,
} from "../helpers/video.ts";

describe("Video splitter: playback", () => {
  it("plays a WebM, shows the frame it seeks to and plays muted", async () => {
    const { file } = workFolderWith("video/vp9-opus.webm");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");

    expect(await waitForPreview()).toBe("playable");
    const loaded = await waitForLoadedData();
    expect([loaded.videoWidth, loaded.videoHeight]).toEqual([320, 180]);

    await waitForTimeline();
    const table = await frameTableOf(file);
    expect(table.times.length).toBe(250);

    // Frame 0 as the engine presents it, reached the way the app gets there.
    await watchPresentedFrames();
    const first = await presentedAfter(async () => {
      await stepWithButtons(table, 0, ["nextFrame", "previousFrame"]);
    });
    let n = 0;
    const shown = await presentedAfter(async () => {
      n = await stepWithButtons(table, 0, [
        "nextKeyframe",
        "nextKeyframe",
        "nextFrame",
        "nextFrame",
        "nextFrame",
      ]);
    });
    expect(n).toBe(53);
    expect(frameAtMediaTime(table, shown, originFrom(table, first))).toBe(n);
    expect((await positionLabel()).split(" of ")[0]).toBe(
      `Position ${formatMillis(table.times[n])}`,
    );

    expect(await playMutedFor(300)).toBeGreaterThanOrEqual(0.3);
    expect(await cspViolations()).toEqual([]);
  });

  it("plays an H.264 MP4 where the webview decodes H.264, and falls back where it cannot", async function () {
    const { file } = workFolderWith("video/h264-bframes.mp4");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");
    const preview = await waitForPreview();
    expect(await cspViolations()).toEqual([]);
    if (process.platform === "linux" && process.env.CI) {
      // CI leaves out gst-libav, as a minimal Linux install does.
      expect(preview).toBe("fallback");
      return;
    }
    if (preview === "fallback" && process.platform !== "darwin") {
      // Windows Server runners may lack the decoders; this check does not block there yet.
      console.warn("H.264 with AAC does not play in this webview; the check is skipped");
      this.skip();
    }
    expect(preview).toBe("playable");
    const loaded = await waitForLoadedData();
    expect([loaded.videoWidth, loaded.videoHeight]).toEqual([320, 240]);
    expect(await playMutedFor(300)).toBeGreaterThanOrEqual(0.3);
    expect(await cspViolations()).toEqual([]);
  });
});
