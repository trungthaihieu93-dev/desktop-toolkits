import type { FrameTable } from "@/lib/ipc";
import {
  endSecs,
  frameAt,
  frameAtMediaTime,
  frameDuration,
  keyframeAtOrBefore,
  measureFirstFrame,
  nearestFrame,
  nextKeyframe,
  nextPresentedTime,
  originFrom,
  peaksOnMediaTimeline,
  previousKeyframe,
  seekTimeFor,
  toCutTime,
  toMediaTime,
  videoStart,
} from "./media-time";

/** 25 fps frames from `start`, keyframes every `gop` frames. */
function table(count: number, start = 0, gop = 10): FrameTable {
  const times = Float64Array.from({ length: count }, (_, i) => start + i * 0.04);
  const keyframes = Uint32Array.from({ length: Math.ceil(count / gop) }, (_, i) => i * gop);
  return { times, keyframes };
}

describe("frames on the cut timeline", () => {
  it("finds the frame shown at a time, despite rounding", () => {
    const t = table(100);
    expect(frameAt(t, 0)).toBe(0);
    expect(frameAt(t, 0.039)).toBe(0);
    expect(frameAt(t, 3 * 0.04)).toBe(3);
    expect(frameAt(t, 0.12 - 1e-9)).toBe(3);
    expect(frameAt(t, -5)).toBe(0);
    expect(frameAt(t, 1e6)).toBe(99);
  });

  it("finds the nearest frame start for times from elsewhere", () => {
    const t = table(100);
    expect(nearestFrame(t, 0.059)).toBe(1);
    expect(nearestFrame(t, 0.061)).toBe(2);
  });

  it("knows each frame's duration and where the video ends", () => {
    const t = table(10, 0.5);
    expect(frameDuration(t, 0)).toBeCloseTo(0.04);
    expect(frameDuration(t, 9)).toBeCloseTo(0.04);
    expect(endSecs(t)).toBeCloseTo(0.9);
    expect(videoStart(t)).toBe(0.5);
  });

  it("steps between keyframes, treating frame 0 as one", () => {
    const t = table(35);
    expect(keyframeAtOrBefore(t, 27)).toBe(20);
    expect(keyframeAtOrBefore(t, 20)).toBe(20);
    expect(nextKeyframe(t, 20)).toBe(30);
    expect(nextKeyframe(t, 30)).toBeNull();
    expect(previousKeyframe(t, 20)).toBe(10);
    expect(previousKeyframe(t, 3)).toBe(0);
    expect(previousKeyframe(t, 0)).toBeNull();
    const noKeyAtZero: FrameTable = { times: t.times, keyframes: Uint32Array.from([12]) };
    expect(keyframeAtOrBefore(noKeyAtZero, 5)).toBe(0);
  });
});

describe("the one conversion between cut time and media time", () => {
  it("converts both ways with the measured origin", () => {
    expect(toMediaTime(10, -0.5)).toBe(9.5);
    expect(toCutTime(9.5, -0.5)).toBe(10);
  });

  it("seeks to the middle of a frame on a timeline with another origin", () => {
    // The video starts 0.5 s into the cut timeline; the element shows its first frame at 0.
    const t = table(100, 0.5);
    const origin = originFrom(t, 0);
    expect(origin).toBe(-0.5);
    const target = seekTimeFor(t, 7, origin);
    expect(target).toBeCloseTo(7 * 0.04 + 0.02);
    expect(frameAtMediaTime(t, target, origin)).toBe(7);
  });

  it("takes the timelines as sharing their origin when nothing was measured", () => {
    expect(originFrom(table(10, 0.5), null)).toBe(0);
  });
});

describe("measuring presented frames", () => {
  afterEach(() => vi.useRealTimers());

  function videoWithFrames(mediaTime: number | null) {
    const video = document.createElement("video");
    const request = vi.fn((cb: (now: number, m: { mediaTime: number }) => void) => {
      if (mediaTime !== null) queueMicrotask(() => cb(0, { mediaTime }));
      return 1;
    });
    Object.assign(video, { requestVideoFrameCallback: request });
    return video;
  }

  it("reads the first frame's media time after seeking to the start", async () => {
    const video = videoWithFrames(0.5);
    video.currentTime = 3;
    expect(await measureFirstFrame(video)).toBe(0.5);
    expect(video.currentTime).toBe(0);
  });

  it("gives up when no frame is presented in time", async () => {
    vi.useFakeTimers();
    const measured = measureFirstFrame(videoWithFrames(null), 2_000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await measured).toBeNull();
  });

  it("does not measure without frame callbacks, and confirms seeks with timeupdate", async () => {
    const video = document.createElement("video");
    expect(await measureFirstFrame(video)).toBeNull();
    const presented = nextPresentedTime(video, 1_000);
    video.currentTime = 4.2;
    video.dispatchEvent(new Event("timeupdate"));
    expect(await presented).toBe(4.2);
  });
});

describe("peaks on the media timeline", () => {
  it("places audio that starts late, and pads or trims to the timeline", () => {
    const peaks = { peaks: [0.5, 0.6, 0.7], secondsPerPeak: 1, startSecs: 2 };
    expect(peaksOnMediaTimeline(peaks, 6, 0)).toEqual([0, 0, 0.5, 0.6, 0.7, 0]);
    expect(peaksOnMediaTimeline(peaks, 6, -2.4)).toEqual([0.5, 0.6, 0.7, 0, 0, 0]);
    expect(peaksOnMediaTimeline(peaks, 3, 0)).toEqual([0, 0, 0.5]);
  });

  it("draws a flat line without audio", () => {
    const flat = peaksOnMediaTimeline(null, 60, 0);
    expect(flat.length).toBeGreaterThan(1);
    expect(flat.every((p) => p === 0)).toBe(true);
  });
});
