import { $, $$, browser, expect } from "@wdio/globals";
import {
  clickWaveformAt,
  cspViolations,
  openFile,
  openSplitter,
  outputsIn,
  splitButton,
  tempFilesIn,
  waitForSplitReady,
  waitForWaveform,
  workFolderWith,
} from "../helpers/app.ts";

describe("MP3 splitter: manual markers", () => {
  it("splits at a marker placed at the playhead", async () => {
    const { dir, file } = workFolderWith("cbr-44k-stereo-tagged.mp3");
    await openSplitter();
    await openFile(file);
    await waitForWaveform();
    await expect($("aria/File details")).toHaveText(expect.stringContaining("Night Owls"));
    // The waveform draws in a shadow root with its own stylesheet; the release CSP must allow it.
    expect(await cspViolations()).toEqual([]);

    // Seek by clicking the waveform left of centre, then add a marker there with M.
    await clickWaveformAt(0.35);
    await browser.keys("m");

    await waitForSplitReady();
    await expect(splitButton()).toHaveText("Split into 2 files");
    await expect($("aria/File name preview")).toHaveText(
      expect.stringContaining("cbr-44k-stereo-tagged - 02.mp3"),
    );
    await (await splitButton()).click();

    const result = await $("h2*=files written");
    await result.waitForDisplayed({ timeout: 60_000 });
    await expect(result).toHaveText("2 files written");
    expect(outputsIn(dir, file)).toEqual([
      "cbr-44k-stereo-tagged - 01.mp3",
      "cbr-44k-stereo-tagged - 02.mp3",
    ]);
    expect(tempFilesIn(dir)).toEqual([]);
  });

  it("moves a selected marker with the arrow keys and deletes it", async () => {
    const { file } = workFolderWith("cbr-44k-stereo-tagged.mp3");
    await openSplitter();
    await openFile(file);
    await waitForWaveform();
    await clickWaveformAt(0.4);
    await browser.keys("m");

    const rows = () => $$("table[aria-label='Segments'] tbody tr");
    await browser.waitUntil(async () => (await rows().length) === 2);
    const before = await (await rows())[0].getAttribute("aria-label");
    await browser.keys("ArrowRight");
    await browser.waitUntil(
      async () => (await (await rows())[0].getAttribute("aria-label")) !== before,
      {
        timeoutMsg: "the marker did not move",
      },
    );
    await browser.keys("Delete");
    await browser.waitUntil(async () => (await rows().length) === 1, {
      timeoutMsg: "the marker was not deleted",
    });
  });
});
