import { $, browser, expect } from "@wdio/globals";
import { cspViolations } from "../helpers/app.ts";

describe("App shell", () => {
  before(async () => {
    await browser.execute(() => {
      window.location.hash = "#/";
    });
  });

  it("shows the catalogue with Multimedia and the MP3 Splitter", async () => {
    await expect($("h1=Catalogue")).toBeDisplayed();
    await expect($("h2=Multimedia")).toBeDisplayed();
    // The engine check passed with the real bundled FFmpeg, so the tool is a link.
    const card = await $("a*=Split an MP3 into parts without re-encoding.");
    await card.waitForDisplayed({ timeout: 20_000 });
  });

  it("opens the MP3 Splitter from the sidebar and returns to the catalogue", async () => {
    const sidebar = await $("aria/Tools");
    await sidebar.$("a=MP3 Splitter").click();
    await expect($("h1=MP3 Splitter")).toBeDisplayed();
    await expect(sidebar.$("a=MP3 Splitter")).toHaveAttribute("aria-current", "page");

    await sidebar.$("a=Catalogue").click();
    await expect($("h1=Catalogue")).toBeDisplayed();
  });

  it("shows the About dialog with the FFmpeg notice", async () => {
    await $("button=About Desktop Toolkits").click();
    const dialog = await $('[role="dialog"]');
    await dialog.waitForDisplayed();
    await expect(dialog).toHaveText(expect.stringContaining("Version 0.1.0"));
    await expect(dialog).toHaveText(
      expect.stringContaining("GNU Lesser General Public License version 2.1 or later"),
    );
    await browser.keys("Escape");
    await dialog.waitForDisplayed({ reverse: true });
    expect(await cspViolations()).toEqual([]);
  });
});
