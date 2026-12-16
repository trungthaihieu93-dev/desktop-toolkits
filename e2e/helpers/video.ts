// Helpers for the video specs: the preview's media state, frames as the engine presents them, and
// the frame table Rust built. Assertions use media state only, never pixels: under Xvfb or a
// software renderer a decoded frame can still paint black.
//
// Asynchronous work in the page is started by one script and polled by the next, so nothing
// depends on the embedded WebDriver awaiting a promise a script returns.
import { $, $$, browser } from "@wdio/globals";
import { parseClock } from "../../src/lib/format.ts";
import { decodeFrameTable } from "../../src/lib/ipc/commands.ts";
import type { FrameTable } from "../../src/lib/ipc/types.ts";
import { stepFrom, type Step } from "../../src/tools/video-splitter/frame-navigation.ts";

interface Page {
  dtkFrames?: number[];
  dtkWatched?: HTMLVideoElement;
  dtkAsync?: Record<string, { done: boolean; value?: unknown; error?: string }>;
  __TAURI__: {
    core: {
      invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>;
      Channel: new () => unknown;
    };
  };
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, meta: { mediaTime: number }) => void,
  ) => number;
};

/** Runs a Tauri command from the page and returns its answer. */
async function invoke(command: string, args: Record<string, unknown>): Promise<unknown> {
  const key = `${command}-${Date.now()}-${Math.random()}`;
  await browser.execute(
    (k, c, a) => {
      const page = window as unknown as Page;
      const store = (page.dtkAsync ??= {});
      store[k] = { done: false };
      const core = page.__TAURI__.core;
      // Commands that report progress take a channel; one nobody listens to is harmless.
      const withChannel = { ...a, onProgress: new core.Channel() };
      core.invoke(c, withChannel).then(
        (value) => {
          // Raw bytes cross the WebDriver bridge as a list of numbers.
          const plain =
            value instanceof ArrayBuffer ? Array.from(new Uint8Array(value)) : (value as unknown);
          store[k] = { done: true, value: plain };
        },
        (error: unknown) => {
          store[k] = { done: true, error: JSON.stringify(error) };
        },
      );
    },
    key,
    command,
    args,
  );
  let result: { done: boolean; value?: unknown; error?: string } = { done: false };
  await browser.waitUntil(
    async () => {
      result = await browser.execute(
        (k) => (window as unknown as Page).dtkAsync?.[k] ?? { done: false },
        key,
      );
      return result.done;
    },
    { timeout: 60_000, timeoutMsg: `${command} did not answer` },
  );
  if (result.error !== undefined) throw new Error(`${command} failed: ${result.error}`);
  return result.value;
}

/** The frame table Rust built for `file`, decoded as the app decodes it. */
export async function frameTableOf(file: string): Promise<FrameTable> {
  const bytes = (await invoke("frame_table", {
    jobId: `frames-${crypto.randomUUID()}`,
    path: file,
  })) as number[];
  return decodeFrameTable(Uint8Array.from(bytes).buffer);
}

export type PreviewState = "checking" | "playable" | "fallback";

/** What the preview shows, from its accessible name. */
export async function previewState(): Promise<PreviewState | null> {
  return browser.execute(() => {
    const preview = [...document.querySelectorAll("[role='img'][aria-label]")]
      .map((el) => el.getAttribute("aria-label") ?? "")
      .find((label) => /^(Video preview|Still frame|Loading preview)/.test(label));
    if (preview === undefined) return null;
    if (preview.startsWith("Video preview")) return "playable";
    if (preview.startsWith("Still frame")) return "fallback";
    return "checking";
  });
}

/** Waits until the app has decided whether the preview plays, and returns its decision. */
export async function waitForPreview(timeout = 40_000): Promise<PreviewState> {
  let state: PreviewState | null = null;
  await browser.waitUntil(
    async () => {
      state = await previewState();
      return state === "playable" || state === "fallback";
    },
    { timeout, timeoutMsg: "the app never decided whether the preview plays" },
  );
  return state as unknown as PreviewState;
}

/** Waits for the frame table: the frame steps are enabled once it is built. */
export async function waitForTimeline(timeout = 60_000): Promise<void> {
  await $("aria/Next frame").waitForEnabled({ timeout });
}

export interface VideoState {
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  paused: boolean;
  src: string;
  error: number | null;
}

/** The preview's `<video>` element as the engine reports it. */
export async function videoState(): Promise<VideoState | null> {
  return browser.execute(() => {
    const v = document.querySelector("video");
    if (!v) return null;
    return {
      readyState: v.readyState,
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      currentTime: v.currentTime,
      paused: v.paused,
      src: v.currentSrc,
      error: v.error?.code ?? null,
    };
  });
}

/** Waits until the preview element has its current frame (`loadeddata`) with a picture. */
export async function waitForLoadedData(timeout = 30_000): Promise<VideoState> {
  let state: VideoState | null = null;
  await browser.waitUntil(
    async () => {
      state = await videoState();
      return state !== null && state.readyState >= 2 && state.videoWidth > 0;
    },
    { timeout, timeoutMsg: "the preview never had a frame to show" },
  );
  return state as unknown as VideoState;
}

/** Starts muted playback from the page and returns how far `currentTime` moved before it was
 *  paused again; autoplay is allowed in the app's webviews. */
export async function playMutedFor(millis: number): Promise<number> {
  const start = await browser.execute(() => {
    const v = document.querySelector("video");
    if (!v) return null;
    v.muted = true;
    void v.play().catch(() => {});
    return v.currentTime;
  });
  if (start === null) throw new Error("there is no video element");
  let moved = 0;
  await browser
    .waitUntil(
      async () => {
        const state = await videoState();
        moved = (state?.currentTime ?? start) - start;
        return moved * 1000 >= millis;
      },
      { timeout: Math.max(10_000, millis * 5), interval: 100 },
    )
    .catch(() => {});
  await browser.execute(() => document.querySelector("video")?.pause());
  return moved;
}

/** Records the media time of every frame the preview presents, with `requestVideoFrameCallback`.
 *  Where the engine lacks it, records `currentTime` after each seek instead, and says so. */
export async function watchPresentedFrames(): Promise<"requestVideoFrameCallback" | "seeked"> {
  const mode = await browser.execute(() => {
    const page = window as unknown as Page;
    const v = document.querySelector("video") as FrameCallbackVideo | null;
    if (!v) throw new Error("there is no video element");
    page.dtkFrames = [];
    const mode =
      typeof v.requestVideoFrameCallback === "function" ? "requestVideoFrameCallback" : "seeked";
    if (page.dtkWatched === v) return mode;
    page.dtkWatched = v;
    if (v.requestVideoFrameCallback) {
      const tick = (_now: number, meta: { mediaTime: number }) => {
        page.dtkFrames?.push(meta.mediaTime);
        v.requestVideoFrameCallback?.(tick);
      };
      v.requestVideoFrameCallback(tick);
    } else {
      v.addEventListener("seeked", () => page.dtkFrames?.push(v.currentTime));
    }
    return mode;
  });
  if (mode === "seeked") {
    console.warn("this webview has no requestVideoFrameCallback; frames are read after each seek");
  }
  return mode;
}

/** Runs `action`, then returns the media time of the last frame presented once the preview has
 *  settled (no new frame for 400 ms). Needs {@link watchPresentedFrames} first. */
export async function presentedAfter(action: () => Promise<void>): Promise<number> {
  await browser.execute(() => {
    (window as unknown as Page).dtkFrames = [];
  });
  await action();
  let frames: number[] = [];
  let count = -1;
  let since = 0;
  await browser.waitUntil(
    async () => {
      frames = await browser.execute(() => (window as unknown as Page).dtkFrames ?? []);
      if (frames.length === 0) return false;
      if (frames.length !== count) {
        count = frames.length;
        since = Date.now();
        return false;
      }
      return Date.now() - since >= 400;
    },
    { timeout: 15_000, interval: 100, timeoutMsg: "the preview presented no frame" },
  );
  return frames[frames.length - 1];
}

const STEP_BUTTONS: Record<Step, string> = {
  previousFrame: "Previous frame",
  nextFrame: "Next frame",
  previousKeyframe: "Previous keyframe",
  nextKeyframe: "Next keyframe",
};

/** Presses the timeline's step buttons in order and returns the frame they lead to from `from`,
 *  by the app's own stepping rules. */
export async function stepWithButtons(
  table: FrameTable,
  from: number,
  steps: Step[],
): Promise<number> {
  let frame = from;
  for (const step of steps) {
    await $(`aria/${STEP_BUTTONS[step]}`).click();
    frame = stepFrom(table, frame, step);
  }
  return frame;
}

/** The timeline's position read-out: "Position 0:00:02.120 of 0:00:10.000". */
export async function positionLabel(): Promise<string> {
  return (await $("[role='status'][aria-label^='Position ']").getAttribute("aria-label")) ?? "";
}

/** The parts table's rows as start and end times, from each row's accessible name
 *  ("Part 2, 0:00:01.000 to 0:00:02.000"). */
export async function partTimes(): Promise<{ start: number; end: number }[]> {
  const labels = await $$("table[aria-label='Parts'] tbody tr").map(
    async (row) => (await row.getAttribute("aria-label")) ?? "",
  );
  return labels.map((label) => {
    const match = /^Part \d+, (\S+) to (\S+)$/.exec(label);
    if (!match) throw new Error(`unexpected part row "${label}"`);
    return { start: parseClock(match[1]) ?? NaN, end: parseClock(match[2]) ?? NaN };
  });
}

/** Places markers by dividing the video into `parts` equal parts. */
export async function markEqualParts(parts: number): Promise<void> {
  await $("button[role='tab']=Interval").click();
  await $("aria/Equal parts").click();
  const count = await $("aria/Number of parts");
  await count.clearValue();
  await count.setValue(String(parts));
  await $("button=Generate markers").click();
}
