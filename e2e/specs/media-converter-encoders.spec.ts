import { $, browser, expect } from "@wdio/globals";
import { cspViolations, openFile, openTool, option, workFolderWith } from "../helpers/app.ts";

const FRAMEWORKS = ["Media Foundation", "VideoToolbox", "VAAPI"];

describe("Media converter: encoders", () => {
  it("shows whether each MP4 encoder works here, and why not when it does not", async () => {
    const { file } = workFolderWith("video/vp9-opus.webm");
    await openTool("media-converter");
    await openFile(file, "media-converter");
    await option("Format", "MP4").click();

    const codecs = await $("[role='radiogroup'][aria-label='Video codec']");
    await browser.waitUntil(async () => (await codecs.getAttribute("aria-busy")) === null, {
      timeout: 60_000,
      timeoutMsg: "the encoder check never finished",
    });

    let working = 0;
    for (const name of ["H.264", "HEVC"]) {
      const codec = await option("Video codec", name);
      const text = await codec.getText();
      if ((await codec.getAttribute("aria-disabled")) === "true") {
        // Unavailable options stay listed, focusable, and explained.
        expect(text).toMatch(/Unavailable|Doesn't suit this file/);
        const reasonIds = ((await codec.getAttribute("aria-describedby")) ?? "").split(" ");
        const reasons = await Promise.all(
          reasonIds.filter(Boolean).map((id) => $(`[id='${id}']`).getText()),
        );
        expect(reasons.join(" ").trim().length).toBeGreaterThan(0);
        console.warn(`${name} is unavailable here: ${reasons.join(" ")}`);
      } else {
        expect(FRAMEWORKS.some((f) => text.includes(f))).toBe(true);
        console.warn(`${name} is available here: ${text}`);
        working++;
      }
    }
    if (working === 0) {
      await expect($("[role='note']*=No MP4 encoder works on this computer.")).toBeDisplayed();
    }
    expect(await cspViolations()).toEqual([]);
  });
});
