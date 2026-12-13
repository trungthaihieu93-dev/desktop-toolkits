import { $, expect } from "@wdio/globals";
import {
  openFile,
  openSplitter,
  outputsIn,
  splitButton,
  tempFilesIn,
  waitForSplitReady,
  waitForWaveform,
  withText,
  workFolderWith,
} from "../helpers/app.ts";

describe("MP3 splitter: silence detection", () => {
  it("suggests a marker in each gap, and splits once they are accepted", async () => {
    const { dir, file } = workFolderWith("three-tones.mp3");
    await openSplitter();
    await openFile(file);
    await waitForWaveform();

    await $("button[role='tab']=Silence").click();
    await $("button=Detect silence").click();
    await $("span=2 markers suggested").waitForDisplayed({ timeout: 30_000 });
    await expect(withText("Accept or discard the suggested markers first.")).toBeDisplayed();
    await expect(splitButton()).toBeDisabled();

    await $("button=Accept all").click();
    await waitForSplitReady();
    await expect(splitButton()).toHaveText("Split into 3 files");
    await (await splitButton()).click();

    await $("h2=3 files written").waitForDisplayed({ timeout: 60_000 });
    expect(outputsIn(dir, file)).toEqual([
      "three-tones - 01.mp3",
      "three-tones - 02.mp3",
      "three-tones - 03.mp3",
    ]);
    expect(tempFilesIn(dir)).toEqual([]);
  });
});
