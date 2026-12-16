import { writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import {
  clickWaveformAt,
  nextDialogsReturn,
  nextFolderDialogReturns,
  openFile,
  openSplitter,
  outputsIn,
  splitButton,
  waitForSplitReady,
  withText,
  workFolderWith,
} from "../helpers/app.ts";

async function addMarkerAtLeft() {
  await clickWaveformAt(0.35);
  await browser.keys("m");
}

describe("MP3 splitter: errors and conflicts", () => {
  it("explains a file that is not an MP3", async () => {
    const { file } = workFolderWith("not-an-mp3.mp3");
    await openSplitter();
    await nextDialogsReturn(file);
    await $("aria/Open an MP3 file, or drop one here").click();
    const alert = await $("[role='alert']");
    await alert.waitForDisplayed({ timeout: 20_000 });
    await expect(alert).toHaveText(expect.stringContaining("Not an MP3 file"));
  });

  it("asks before replacing an existing file, and going back writes nothing", async () => {
    const { dir, file } = workFolderWith("cbr-44k-stereo-tagged.mp3");
    const existing = path.join(dir, "cbr-44k-stereo-tagged - 02.mp3");
    writeFileSync(existing, "the user's own file");
    await openSplitter();
    await openFile(file);
    await addMarkerAtLeft();
    await waitForSplitReady();
    await (await splitButton()).click();

    const prompt = await $("[role='alertdialog']");
    await prompt.waitForDisplayed({ timeout: 20_000 });
    await expect(prompt).toHaveText(expect.stringContaining("Replace 1 existing file?"));
    await prompt.$("button=Go back").click();
    await prompt.waitForDisplayed({ reverse: true });

    expect(readFileSync(existing, "utf8")).toBe("the user's own file");
    expect(outputsIn(dir, file)).toEqual(["cbr-44k-stereo-tagged - 02.mp3"]);
  });

  it("replaces an existing file only after confirmation", async () => {
    const { dir, file } = workFolderWith("cbr-44k-stereo-tagged.mp3");
    const existing = path.join(dir, "cbr-44k-stereo-tagged - 02.mp3");
    writeFileSync(existing, "old version");
    await openSplitter();
    await openFile(file);
    await addMarkerAtLeft();
    await waitForSplitReady();
    await (await splitButton()).click();

    const prompt = await $("[role='alertdialog']");
    await prompt.waitForDisplayed({ timeout: 20_000 });
    await prompt.$("button=Replace 1 file").click();
    await $("h2=2 files written").waitForDisplayed({ timeout: 60_000 });
    expect(readFileSync(existing).subarray(0, 3).toString()).toBe("ID3");
  });

  it("explains an output folder that does not exist and blocks the split", async () => {
    const { dir, file } = workFolderWith("cbr-44k-stereo-tagged.mp3");
    await openSplitter();
    await openFile(file);
    await addMarkerAtLeft();
    await nextFolderDialogReturns(path.join(dir, "no-such-folder"));
    await $("button=Change…").click();

    const message = await withText("The output folder does not exist.");
    await message.waitForDisplayed({ timeout: 20_000 });
    await expect(splitButton()).toBeDisabled();
  });
});
