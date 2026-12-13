import { $, $$, expect } from "@wdio/globals";
import {
  openFile,
  openSplitter,
  outputsIn,
  splitButton,
  tempFilesIn,
  waitForSplitReady,
  workFolderWith,
} from "../helpers/app.ts";

async function setNumber(label: string, value: string) {
  const input = await $(`aria/${label}`);
  await input.clearValue();
  await input.setValue(value);
}

describe("MP3 splitter: interval and equal parts", () => {
  it("splits every 12 seconds, with the remainder as the last part", async () => {
    const { dir, file } = workFolderWith("long-30s-mono.mp3");
    await openSplitter();
    await openFile(file);
    await $("button[role='tab']=Interval").click();
    await setNumber("Minutes", "0");
    await setNumber("Seconds", "12");
    await $("button=Generate markers").click();

    await waitForSplitReady();
    await expect(splitButton()).toHaveText("Split into 3 files");
    // Markers at 12 s and 24 s (on frame boundaries); the 30-second file leaves about 6 s.
    const rows = await $$("table[aria-label='Segments'] tbody tr");
    await expect(rows[1]).toHaveText(expect.stringContaining("0:12.0"));
    await expect(rows[2]).toHaveText(expect.stringContaining("0:06.0"));
    await (await splitButton()).click();
    await $("h2=3 files written").waitForDisplayed({ timeout: 60_000 });
    expect(outputsIn(dir, file)).toHaveLength(3);
    expect(tempFilesIn(dir)).toEqual([]);
  });

  it("splits into equal parts", async () => {
    const { dir, file } = workFolderWith("long-30s-mono.mp3");
    await openSplitter();
    await openFile(file);
    await $("button[role='tab']=Interval").click();
    await $("aria/Equal parts").click();
    await setNumber("Number of parts", "5");
    await $("button=Generate markers").click();

    await waitForSplitReady();
    await expect(splitButton()).toHaveText("Split into 5 files");
    await (await splitButton()).click();
    await $("h2=5 files written").waitForDisplayed({ timeout: 60_000 });
    expect(outputsIn(dir, file)).toEqual([
      "long-30s-mono - 01.mp3",
      "long-30s-mono - 02.mp3",
      "long-30s-mono - 03.mp3",
      "long-30s-mono - 04.mp3",
      "long-30s-mono - 05.mp3",
    ]);
  });
});
