import { readFileSync, writeFileSync } from "node:fs";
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
import { markEqualParts, waitForTimeline } from "../helpers/video.ts";

/** The first four bytes of every Matroska and WebM file. */
const EBML_MAGIC = "1a45dfa3";

describe("Video splitter: cancel and conflicts", () => {
  it("cancels a running split, keeps finished parts and leaves no partial file", async () => {
    const { dir, file } = workFolderWith("video/vp9-opus.webm");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");
    await waitForTimeline();
    // Many short re-encoded parts keep the run going long enough to cancel it.
    await $("[role='radiogroup'][aria-label='Cut']").$("button=Precise").click();
    await markEqualParts(100);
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
    expect(outputsIn(dir, file, ".webm").length).toBeLessThan(100);
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });

  it("asks before replacing an existing part, and replaces it only when confirmed", async () => {
    const { dir, file } = workFolderWith("video/vp9-opus.webm");
    const existing = path.join(dir, "vp9-opus - 02.webm");
    writeFileSync(existing, "the user's own file");
    await openTool("video-splitter");
    await openFile(file, "video-splitter");
    await waitForTimeline();
    await markEqualParts(2);
    await waitForSplitReady(30_000);

    await (await splitButton()).click();
    const prompt = await $("[role='alertdialog']");
    await prompt.waitForDisplayed({ timeout: 20_000 });
    await expect(prompt).toHaveText(expect.stringContaining("Replace 1 existing file?"));
    await prompt.$("button=Go back").click();
    await prompt.waitForDisplayed({ reverse: true });
    expect(readFileSync(existing, "utf8")).toBe("the user's own file");
    expect(outputsIn(dir, file, ".webm")).toEqual(["vp9-opus - 02.webm"]);

    await waitForSplitReady();
    await (await splitButton()).click();
    await prompt.waitForDisplayed({ timeout: 20_000 });
    await prompt.$("button=Replace 1 file").click();
    await $("h2=2 files written").waitForDisplayed({ timeout: 60_000 });
    expect(readFileSync(existing).subarray(0, 4).toString("hex")).toBe(EBML_MAGIC);
    expect(outputsIn(dir, file, ".webm")).toEqual(["vp9-opus - 01.webm", "vp9-opus - 02.webm"]);
    expect(tempFilesIn(dir)).toEqual([]);
    expect(await cspViolations()).toEqual([]);
  });
});
