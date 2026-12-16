// The preview's clock and Rust's frame table start at different points when a file's audio starts
// before its video, or when an MP4 has B-frames and no edit list. The app converts between them in
// media-time.ts; here the engine's own presented frames check that conversion.
import { expect } from "@wdio/globals";
import { formatMillis } from "../../src/lib/format.ts";
import {
  frameAtMediaTime,
  originFrom,
  videoStart,
} from "../../src/tools/video-splitter/media-time.ts";
import { cspViolations, openFile, openTool, workFolderWith } from "../helpers/app.ts";
import {
  frameTableOf,
  positionLabel,
  presentedAfter,
  stepWithButtons,
  waitForPreview,
  waitForTimeline,
  watchPresentedFrames,
} from "../helpers/video.ts";

// Where each file must play. Elsewhere a fallback skips the check: Linux CI leaves out gst-libav,
// as a minimal install does, so H.264 never plays there, and WebKit on macOS has no Matroska.
// Windows Server runners decode H.264 and AAC (checked in CI on 2026-12-16).
const CASES: { fixture: string; mustPlayOn: NodeJS.Platform[]; videoStartsLate: boolean }[] = [
  {
    fixture: "video/audio-first.webm",
    mustPlayOn: ["win32", "linux", "darwin"],
    videoStartsLate: true,
  },
  { fixture: "video/audio-first.mkv", mustPlayOn: ["win32"], videoStartsLate: true },
  {
    fixture: "video/h264-no-editlist.mp4",
    mustPlayOn: ["win32", "darwin"],
    videoStartsLate: false,
  },
];

describe("Video splitter: time origin", () => {
  for (const { fixture, mustPlayOn, videoStartsLate } of CASES) {
    it(`shows the frame the timeline names in ${fixture}`, async function () {
      const { file } = workFolderWith(fixture);
      await openTool("video-splitter");
      await openFile(file, "video-splitter");
      const preview = await waitForPreview();
      expect(await cspViolations()).toEqual([]);
      if (preview === "fallback") {
        if (mustPlayOn.includes(process.platform)) {
          throw new Error(`${fixture} should play in this webview`);
        }
        console.warn(`${fixture} does not play in this webview; its origin check is skipped`);
        this.skip();
      }

      await waitForTimeline();
      const table = await frameTableOf(file);
      if (videoStartsLate) expect(videoStart(table)).toBeCloseTo(0.5, 3);

      await watchPresentedFrames();
      const first = await presentedAfter(async () => {
        await stepWithButtons(table, 0, ["nextFrame", "previousFrame"]);
      });
      let n = 0;
      const shown = await presentedAfter(async () => {
        n = await stepWithButtons(table, 0, ["nextKeyframe", "nextKeyframe", "nextFrame"]);
      });
      expect(n).toBeGreaterThan(table.keyframes[1]);
      expect(frameAtMediaTime(table, shown, originFrom(table, first))).toBe(n);
      expect((await positionLabel()).split(" of ")[0]).toBe(
        `Position ${formatMillis(table.times[n])}`,
      );
      expect(await cspViolations()).toEqual([]);
    });
  }
});
