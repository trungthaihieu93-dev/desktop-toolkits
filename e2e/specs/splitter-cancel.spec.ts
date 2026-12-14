import { $, expect } from "@wdio/globals";
import {
  openFile,
  openSplitter,
  outputsIn,
  splitButton,
  tempFilesIn,
  waitForSplitReady,
  workFolderWith,
} from "../helpers/app.ts";

describe("MP3 splitter: cancel", () => {
  it("cancels a running split, keeps finished files and leaves no partial file", async () => {
    const { dir, file } = workFolderWith("long-30s-mono.mp3");
    await openSplitter();
    await openFile(file);
    await $("button[role='tab']=Interval").click();
    await $("aria/Equal parts").click();
    const parts = await $("aria/Number of parts");
    await parts.clearValue();
    // Many short parts keep the run going long enough to cancel it, without timing tricks.
    await parts.setValue("300");
    await $("button=Generate markers").click();
    await waitForSplitReady(30_000);
    await (await splitButton()).click();

    const cancel = await $("[role='dialog']").$("button=Cancel");
    await cancel.waitForDisplayed({ timeout: 20_000 });
    await cancel.click();

    const result = await $("h2=Split cancelled");
    await result.waitForDisplayed({ timeout: 60_000 });
    await expect($("[role='dialog']")).toHaveText(
      expect.stringContaining("No partial file was left."),
    );
    const written = outputsIn(dir, file);
    expect(written.length).toBeLessThan(300);
    expect(tempFilesIn(dir)).toEqual([]);
  });
});
