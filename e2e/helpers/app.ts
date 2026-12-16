// Helpers for the end-to-end specs. Files are prepared and checked from Node; the app is driven
// through WebdriverIO with the native dialogs mocked.
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { $, browser } from "@wdio/globals";

export const FIXTURES = path.resolve(import.meta.dirname, "../../crates/media-core/tests/fixtures");

/** A fresh folder holding a copy of `fixture` (a path under FIXTURES), so outputs land beside it
 *  (the default folder). */
export function workFolderWith(fixture: string): { dir: string; file: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "dtk-e2e-"));
  const file = path.join(dir, path.basename(fixture));
  copyFileSync(path.join(FIXTURES, fixture), file);
  return { dir, file };
}

/** Output files in `dir` ending in `extension`, excluding `source`, sorted by name. */
export function outputsIn(dir: string, source: string, extension = ".mp3"): string[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith(extension) && n !== path.basename(source))
    .sort();
}

/** The splitter's hidden temporary files left in `dir` (there must be none). */
export function tempFilesIn(dir: string): string[] {
  return readdirSync(dir).filter((n) => n.startsWith(".dtk-"));
}

/** The open buttons of the tools' empty pages, which also take a dropped file. */
export const OPEN_LABEL = {
  "mp3-splitter": "Open an MP3 file, or drop one here",
  "video-splitter": "Open a video file, or drop one here",
  "media-converter": "Open a media file, or drop one here",
} as const;

export type ToolId = keyof typeof OPEN_LABEL;

/** Opens the MP3 splitter fresh: reload the app on its route, so each test starts clean. */
export async function openSplitter(): Promise<void> {
  await openTool("mp3-splitter");
}

/** Opens a tool fresh: reload the app on its route, so each test starts clean. */
export async function openTool(tool: ToolId): Promise<void> {
  // Reload after the script returns: a reload inside it never answers the WebDriver call. The
  // marker tells the old page from the new one.
  await browser.execute((route) => {
    (window as unknown as { dtkStale?: boolean }).dtkStale = true;
    window.location.hash = `#/tools/${route}`;
    setTimeout(() => window.location.reload(), 0);
  }, tool);
  await browser.waitUntil(
    async () =>
      browser
        .execute(() => (window as unknown as { dtkStale?: boolean }).dtkStale !== true)
        .catch(() => false),
    { timeout: 20_000, timeoutMsg: "the app did not reload" },
  );
  await $(`aria/${OPEN_LABEL[tool]}`).waitForDisplayed({ timeout: 20_000 });
}

/** Makes the next file dialogs return `results`, in order. */
export async function nextDialogsReturn(...results: (string | null)[]): Promise<void> {
  const dialog = await browser.tauri.mock("plugin:dialog|open");
  for (const result of results) {
    await dialog.mockReturnValueOnce(result);
  }
}

/** Makes the next output folder dialog, the app's own command, return `folder`. */
export async function nextFolderDialogReturns(folder: string | null): Promise<void> {
  const dialog = await browser.tauri.mock("pick_output_folder");
  await dialog.mockReturnValueOnce(folder);
}

/** Opens `file` in `tool` through the (mocked) open dialog and waits for its details. */
export async function openFile(file: string, tool: ToolId = "mp3-splitter"): Promise<void> {
  await nextDialogsReturn(file);
  await $(`aria/${OPEN_LABEL[tool]}`).click();
  await $("aria/File details").waitForDisplayed({ timeout: 30_000 });
}

/** Any element whose own text contains `text`. (A bare `*=text` selector matches links only.) */
export const withText = (text: string) => $(`//*[contains(text(), ${JSON.stringify(text)})]`);

/** The option named `title` in the radio group labelled `group`. A row names it in its title, a
 *  segmented button in its whole text. */
export function option(group: string, title: string) {
  const name = JSON.stringify(title);
  return $(
    `//*[@role='radiogroup' and @aria-label=${JSON.stringify(group)}]` +
      `//*[@role='radio'][normalize-space(.)=${name} or .//*[normalize-space(text())=${name}]]`,
  );
}

export async function waitForWaveform(timeout = 30_000): Promise<void> {
  await $('[aria-label^="Waveform of"]').waitForExist({ timeout });
  await browser.waitUntil(async () => !(await withText("Building waveform").isExisting()), {
    timeout,
    timeoutMsg: "the waveform was not built",
  });
}

/** Clicks the waveform at `fraction` of its width, which seeks there. The embedded WebDriver sends
 *  clicks to the shadow host, never into wavesurfer's shadow root, so the click is dispatched on
 *  wavesurfer's own wrapper element at the matching screen position, as a mouse click would be. */
export async function clickWaveformAt(fraction: number): Promise<void> {
  await waitForWaveform();
  const clicked = await browser.execute((f) => {
    const host = document.querySelector('[aria-label^="Waveform of"]');
    const wrapper = host?.querySelector("div")?.shadowRoot?.querySelector('[part~="wrapper"]');
    if (!wrapper) return false;
    const rect = wrapper.getBoundingClientRect();
    const init = {
      bubbles: true,
      composed: true,
      clientX: rect.left + rect.width * f,
      clientY: rect.top + rect.height / 2,
    };
    wrapper.dispatchEvent(new MouseEvent("click", init));
    return true;
  }, fraction);
  if (!clicked) throw new Error("the waveform's wrapper element was not found");
}

/** What the release content security policy blocked since the page loaded (recorded by the
 *  e2e build in `src/main.tsx`). */
export async function cspViolations(): Promise<string[]> {
  return browser.execute(() => (window as unknown as { cspViolations: string[] }).cspViolations);
}

/** The Split button, whatever number of files its label shows. */
export const splitButton = () => $("button*=Split into");

export async function waitForSplitReady(timeout = 15_000): Promise<void> {
  await browser.waitUntil(async () => (await splitButton()).isEnabled(), {
    timeout,
    timeoutMsg: "the Split button never became enabled",
  });
}

/** Starts the conversion once the output name is planned, and waits for the result. */
export async function convertAndWait(): Promise<string> {
  const convert = await $("button=Convert");
  await browser.waitUntil(async () => convert.isEnabled(), {
    timeout: 30_000,
    timeoutMsg: "the Convert button never became enabled",
  });
  await convert.click();
  const title = await $("h2*=written");
  await title.waitForDisplayed({ timeout: 120_000 });
  return title.getText();
}

// ---- long inputs, built here instead of committed --------------------------------------------

const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

/** Audio frames of an MPEG-1 Layer III fixture (header frame and tags skipped). */
function mpeg1Frames(data: Buffer): Buffer[] {
  let i = 0;
  if (data.subarray(0, 3).toString() === "ID3") {
    i = 10 + ((data[6] << 21) | (data[7] << 14) | (data[8] << 7) | data[9]);
  }
  const frames: Buffer[] = [];
  while (i + 4 <= data.length && data[i] === 0xff && (data[i + 1] & 0xe0) === 0xe0) {
    const bitrate = BITRATES[data[i + 2] >> 4] * 1000;
    const length = Math.floor((144 * bitrate) / 44_100) + ((data[i + 2] >> 1) & 1);
    const frame = data.subarray(i, i + length);
    const header = frame.subarray(36, 40).toString() + frame.subarray(21, 25).toString();
    if (!(frames.length === 0 && /Xing|Info/.test(header))) frames.push(frame);
    i += length;
  }
  return frames;
}

/** Writes an MP3 of about `secs` seconds by repeating a 44.1 kHz fixture's frames. */
export function longFile(fixture: string, secs: number, dir: string, name: string): string {
  const frames = mpeg1Frames(readFileSync(path.join(FIXTURES, fixture)));
  const count = Math.ceil(secs / (1152 / 44_100));
  const out = path.join(dir, name);
  const chunks: Buffer[] = [];
  for (let k = 0; k < count; k++) chunks.push(frames[k % frames.length]);
  writeFileSync(out, Buffer.concat(chunks));
  return out;
}

export function exists(file: string): boolean {
  return existsSync(file);
}
