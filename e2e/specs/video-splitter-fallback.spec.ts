import { $, browser, expect } from "@wdio/globals";
import { cspViolations, openFile, openTool, withText, workFolderWith } from "../helpers/app.ts";
import {
  playMutedFor,
  previewState,
  waitForLoadedData,
  waitForPreview,
  waitForTimeline,
} from "../helpers/video.ts";

describe("Video splitter: fallback preview", () => {
  it("shows still frames for a video the webview cannot play, then plays its preview copy", async () => {
    // MPEG-4 Part 2 in AVI plays in none of the three webviews.
    const { file } = workFolderWith("video/mpeg4-mp3.avi");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");
    expect(await waitForPreview()).toBe("fallback");
    await waitForTimeline();

    // The exact frame at the playhead arrives as an FFmpeg still, decoded and drawn on a canvas
    // under the release CSP.
    await withText("Frame at 0:00:00.000").waitForDisplayed({ timeout: 30_000 });
    const canvas = await browser.execute(() => {
      const c = document.querySelector(
        "[role='img'][aria-label^='Still frame'] canvas",
      ) as HTMLCanvasElement | null;
      return c ? [c.width, c.height] : null;
    });
    expect(canvas).not.toBeNull();
    expect(canvas?.[0]).toBeGreaterThan(0);
    // The MP3 audio may keep the clock (audio-only) or not, depending on the webview.
    await expect(
      $("//*[@role='status'][strong[text()='Audio only.' or text()='No preview.']]"),
    ).toBeDisplayed();

    const original = (await browser.execute(() => document.querySelector("video")?.src)) ?? "";
    await $("button=Create 360p preview copy").click();
    await withText("Playing a 360p preview copy.").waitForDisplayed({ timeout: 120_000 });
    expect(await previewState()).toBe("playable");
    const copy = await waitForLoadedData();
    expect(copy.src).not.toBe(original);
    expect(copy.videoWidth).toBeGreaterThan(0);
    expect(await playMutedFor(300)).toBeGreaterThanOrEqual(0.3);
    expect(await cspViolations()).toEqual([]);
  });
});
