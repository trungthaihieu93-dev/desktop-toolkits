// Frames and the two time references of the video splitter.
//
// Cut time is FFmpeg's `-ss` coordinates: the frame table, peaks, silence and every plan use it,
// and the screen shows it. Media time is the preview element's `currentTime`, which may start
// elsewhere. Media time = cut time + origin, where the origin is measured once per playable
// source. This module holds the only conversion between the two.
import type { FrameTable, Peaks } from "@/lib/ipc";

/** Frame-table times are compared with this much slack, so a time computed from a frame finds
 *  that frame despite rounding. */
const EPSILON = 1e-6;

/** Used for the last frame's duration when the table has a single frame. */
const FALLBACK_FRAME_SECS = 1 / 30;

export const toMediaTime = (cutSecs: number, origin: number) => cutSecs + origin;

export const toCutTime = (mediaSecs: number, origin: number) => mediaSecs - origin;

export const frameCount = (table: FrameTable) => table.times.length;

/** Where the video starts on the cut timeline: zero unless another stream starts first. */
export const videoStart = (table: FrameTable) => table.times[0] ?? 0;

/** How long frame `index` is shown: until the next frame, or as long as the one before it. */
export function frameDuration(table: FrameTable, index: number): number {
  const { times } = table;
  const i = Math.min(Math.max(0, index), times.length - 1);
  if (i + 1 < times.length) return times[i + 1] - times[i];
  if (i > 0) return times[i] - times[i - 1];
  return FALLBACK_FRAME_SECS;
}

/** End of the last frame on the cut timeline. */
export function endSecs(table: FrameTable): number {
  const last = table.times.length - 1;
  return last < 0 ? 0 : table.times[last] + frameDuration(table, last);
}

/** The frame shown at `cutSecs`: the last frame starting at or before it, clamped to the video. */
export function frameAt(table: FrameTable, cutSecs: number): number {
  const { times } = table;
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= cutSecs + EPSILON) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}

/** The frame whose start is nearest `cutSecs`, for times computed elsewhere (interval, silence). */
export function nearestFrame(table: FrameTable, cutSecs: number): number {
  const i = frameAt(table, cutSecs);
  const next = i + 1;
  if (next < table.times.length && table.times[next] - cutSecs < cutSecs - table.times[i]) {
    return next;
  }
  return i;
}

/** The keyframe at or before `frame`. Frame 0 counts as one: a part can always start there. */
export function keyframeAtOrBefore(table: FrameTable, frame: number): number {
  const i = keyframeIndexAfter(table, frame);
  return i === 0 ? 0 : table.keyframes[i - 1];
}

/** Position in `table.keyframes` of the first keyframe after `frame`. */
function keyframeIndexAfter(table: FrameTable, frame: number): number {
  const { keyframes } = table;
  let lo = 0;
  let hi = keyframes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keyframes[mid] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The first keyframe after `frame`, or null when there is none. */
export function nextKeyframe(table: FrameTable, frame: number): number | null {
  const i = keyframeIndexAfter(table, frame);
  return i < table.keyframes.length ? table.keyframes[i] : null;
}

/** The last keyframe before `frame` (frame 0 counting as one), or null at the very start. */
export function previousKeyframe(table: FrameTable, frame: number): number | null {
  return frame <= 0 ? null : keyframeAtOrBefore(table, frame - 1);
}

/** The media time to seek to for showing `frame`: its middle, so rounding cannot land on the
 *  frame before it. */
export function seekTimeFor(table: FrameTable, frame: number, origin: number): number {
  return toMediaTime(table.times[frame] + frameDuration(table, frame) / 2, origin);
}

/** The frame on screen at media time `mediaSecs`. */
export function frameAtMediaTime(table: FrameTable, mediaSecs: number, origin: number): number {
  return frameAt(table, toCutTime(mediaSecs, origin));
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: { mediaTime: number }) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** Resolves to the media time of the next frame `video` presents, or null when the engine cannot
 *  report frames or none comes within `timeoutMs`. `timeupdate` stands in where
 *  `requestVideoFrameCallback` is missing. */
export function nextPresentedTime(
  video: HTMLVideoElement,
  timeoutMs: number,
): Promise<number | null> {
  const v = video as FrameCallbackVideo;
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.removeEventListener("timeupdate", onTime);
      resolve(value);
    };
    const onTime = () => finish(v.currentTime);
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (typeof v.requestVideoFrameCallback === "function") {
      v.requestVideoFrameCallback((_now, metadata) => finish(metadata.mediaTime));
    } else {
      v.addEventListener("timeupdate", onTime);
    }
  });
}

/** Measures where the first video frame sits on `video`'s own timeline: seeks to the start and
 *  reads the presented frame's time. Null when it cannot be measured (no
 *  `requestVideoFrameCallback`, whose `currentTime` stand-in would only echo the seek), in which
 *  case the two timelines are taken to share their origin. Combine with {@link originFrom}. */
export async function measureFirstFrame(
  video: HTMLVideoElement,
  timeoutMs = 2_000,
): Promise<number | null> {
  if (typeof (video as FrameCallbackVideo).requestVideoFrameCallback !== "function") return null;
  const presented = nextPresentedTime(video, timeoutMs);
  video.currentTime = 0;
  return presented;
}

/** The origin from a measured first frame: media time minus the frame table's video start. */
export function originFrom(table: FrameTable, firstFrameMediaTime: number | null): number {
  return firstFrameMediaTime === null ? 0 : firstFrameMediaTime - videoStart(table);
}

/** Peaks laid out on the media timeline, one per `secondsPerPeak` from media time 0 to
 *  `mediaDuration`: the audio starts where it starts on the cut timeline, moved by the origin.
 *  Without audio the line is flat. */
export function peaksOnMediaTimeline(
  peaks: Peaks | null,
  mediaDuration: number,
  origin: number,
): number[] {
  if (!peaks || !(peaks.secondsPerPeak > 0)) return peaks?.peaks ?? new Array<number>(100).fill(0);
  const per = peaks.secondsPerPeak;
  const total = Math.max(1, Math.round(mediaDuration / per));
  const lead = Math.round(toMediaTime(peaks.startSecs, origin) / per);
  const out = new Array<number>(total).fill(0);
  peaks.peaks.forEach((peak, i) => {
    const j = i + lead;
    if (j >= 0 && j < total) out[j] = peak;
  });
  return out;
}
