import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import {
  clickWaveformAt,
  longFile,
  openFile,
  openSplitter,
  outputsIn,
  splitButton,
  tempFilesIn,
  waitForSplitReady,
  waitForWaveform,
} from "../helpers/app.ts";

describe("MP3 splitter: a two-hour file", () => {
  it("opens, stays responsive, and splits into 20 parts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dtk-e2e-long-"));
    const file = longFile("three-tones.mp3", 7_200, dir, "two-hours.mp3");
    await openSplitter();

    const opened = Date.now();
    await openFile(file);
    const detailsAt = Date.now();
    await waitForWaveform(120_000);
    const waveformAt = Date.now();
    await expect($("aria/File details")).toHaveText(expect.stringContaining("2:00:0"));

    // The window answers while idle on a two-hour waveform: zoom in, scroll, and seek.
    await $("aria/Zoom in").click();
    await $("aria/Zoom in").click();
    await clickWaveformAt(0.6);
    await browser.waitUntil(
      async () => !(await $('[aria-label^="Position 0:00.00 of"]').isExisting()),
      { timeout: 5_000, timeoutMsg: "clicking the waveform did not seek" },
    );
    await $("aria/Fit whole file").click();

    await $("button[role='tab']=Interval").click();
    await $("aria/Equal parts").click();
    const parts = await $("aria/Number of parts");
    await parts.clearValue();
    await parts.setValue("20");
    await $("button=Generate markers").click();
    await waitForSplitReady(30_000);
    const splitAt = Date.now();
    await (await splitButton()).click();
    await $("h2=20 files written").waitForDisplayed({ timeout: 300_000 });
    const doneAt = Date.now();

    console.log(
      `two-hour file: details ${detailsAt - opened} ms, waveform ${waveformAt - opened} ms, ` +
        `20-part split ${doneAt - splitAt} ms`,
    );
    expect(outputsIn(dir, file)).toHaveLength(20);
    expect(tempFilesIn(dir)).toEqual([]);
    await browser.keys("Escape");
  });
});
