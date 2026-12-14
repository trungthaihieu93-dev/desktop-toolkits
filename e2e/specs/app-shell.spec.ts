import { readFileSync } from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { cspViolations } from "../helpers/app.ts";

// The version the app reports, from the same config Tauri builds it with.
const appVersion = (
  JSON.parse(
    readFileSync(path.resolve(import.meta.dirname, "../../src-tauri/tauri.conf.json"), "utf8"),
  ) as { version: string }
).version;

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

  it("uses the theme the operating system asks for", async () => {
    // Light and dark backgrounds from src/styles/tokens.css (#f8fafc and #0b1220).
    const { dark, background } = await browser.execute(() => ({
      dark: window.matchMedia("(prefers-color-scheme: dark)").matches,
      background: getComputedStyle(document.body).backgroundColor,
    }));
    expect(background).toBe(dark ? "rgb(11, 18, 32)" : "rgb(248, 250, 252)");
  });

  // Opening with Enter is covered by app-shell.test.tsx: the driver's synthetic keys do not
  // activate links. This checks what jsdom cannot: the focus marker the real webview draws.
  it("marks the focused element visibly", async () => {
    const outline = await browser.execute(() => {
      const link = [...document.querySelectorAll<HTMLAnchorElement>("nav a")].find(
        (a) => a.textContent?.trim() === "MP3 Splitter",
      );
      if (!link) return "no link";
      // Focus as keyboard navigation does, so :focus-visible applies.
      link.focus({ focusVisible: true } as FocusOptions);
      const style = getComputedStyle(link);
      return `${link.matches(":focus-visible")} ${style.outlineStyle} ${style.outlineWidth}`;
    });
    expect(outline).toBe("true solid 2px");
  });

  it("shows the About dialog with the FFmpeg notice", async () => {
    await $("button=About Desktop Toolkits").click();
    const dialog = await $('[role="dialog"]');
    await dialog.waitForDisplayed();
    await expect(dialog).toHaveText(expect.stringContaining(`Version ${appVersion}`));
    await expect(dialog).toHaveText(
      expect.stringContaining("GNU Lesser General Public License version 2.1 or later"),
    );
    await browser.keys("Escape");
    await dialog.waitForDisplayed({ reverse: true });
    expect(await cspViolations()).toEqual([]);
  });
});
