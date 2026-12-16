// What the timeline draws on plain canvases outside wavesurfer's shadow root: keyframe ticks (or
// their density), the thumbnail strip, and the lines that cross every lane (markers, snapped-cut
// ghosts, the playhead). Layout is computed by pure functions; the canvases are redrawn only when
// wavesurfer reports a scroll, zoom or redraw, or when what they show changes.
import type { FrameTable } from "@/lib/ipc";
import { frameAt, keyframeAtOrBefore, toCutTime, toMediaTime } from "./media-time";

/** The span in view, in media seconds, and its width in CSS pixels. */
export interface View {
  start: number;
  end: number;
  width: number;
}

export const xAt = (view: View, secs: number) =>
  ((secs - view.start) / (view.end - view.start)) * view.width;

export const timeAt = (view: View, x: number) =>
  view.start + (x / view.width) * (view.end - view.start);

// ----- ruler ---------------------------------------------------------------------------------

export const RULER_HEIGHT = 16;
const RULER_STEPS = [0.04, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

export interface RulerTick {
  x: number;
  /** Cut seconds, as the label shows them. */
  secs: number;
}

/** Labelled ticks on the cut timeline, at least `minGapPx` apart, at round steps. */
export function rulerTicks(view: View, origin: number, minGapPx = 80): RulerTick[] {
  const span = view.end - view.start;
  if (span <= 0 || view.width <= 0) return [];
  const minStep = (minGapPx / view.width) * span;
  const step = RULER_STEPS.find((s) => s >= minStep) ?? Math.ceil(minStep / 3600) * 3600;
  const ticks: RulerTick[] = [];
  // Adding 0 turns a negative zero into zero.
  const first = Math.ceil(toCutTime(view.start, origin) / step - 1e-9) * step + 0;
  for (let secs = first; toMediaTime(secs, origin) <= view.end + 1e-9; secs += step) {
    ticks.push({ x: xAt(view, toMediaTime(secs, origin)), secs });
  }
  return ticks;
}

export function drawRuler(
  ctx: CanvasRenderingContext2D,
  ticks: RulerTick[],
  width: number,
  label: (secs: number) => string,
  color: string,
) {
  ctx.clearRect(0, 0, width, RULER_HEIGHT);
  ctx.fillStyle = color;
  ctx.font = "11px var(--font-sans), sans-serif";
  ctx.textBaseline = "top";
  for (const tick of ticks) {
    ctx.fillRect(Math.round(tick.x), RULER_HEIGHT - 4, 1, 4);
    ctx.fillText(label(tick.secs), Math.round(tick.x) + 3, 1);
  }
}

// ----- keyframes -----------------------------------------------------------------------------

/** Ticks closer than this become a density band. */
export const MIN_TICK_GAP_PX = 3;
export const KEYFRAME_LANE_HEIGHT = 12;
const TICK = { width: 2, height: 10 };
const BAND = { min: 2, max: 10 };

export type KeyframeLane =
  | { kind: "ticks"; xs: number[] }
  /** Keyframes per column of {@link MIN_TICK_GAP_PX} pixels. */
  | { kind: "density"; counts: number[] };

/** First index in sorted `values` that is at least `value`. */
function lowerBound(values: Float64Array, value: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The keyframes' times on the cut timeline, ascending. */
export function keyframeTimes(table: FrameTable): Float64Array {
  return Float64Array.from(table.keyframes, (k) => table.times[k]);
}

/** Where to draw the keyframes in view: one tick each, or a density band when any two ticks
 *  would sit closer than {@link MIN_TICK_GAP_PX}. Only keyframes in view are visited. */
export function keyframeLane(keyTimes: Float64Array, view: View, origin: number): KeyframeLane {
  const from = lowerBound(keyTimes, toCutTime(view.start, origin));
  const to = lowerBound(keyTimes, toCutTime(view.end, origin) + 1e-9);
  const xs: number[] = [];
  let dense = to - from > view.width / MIN_TICK_GAP_PX;
  for (let i = from; i < to && !dense; i++) {
    const x = xAt(view, toMediaTime(keyTimes[i], origin));
    if (xs.length > 0 && x - xs[xs.length - 1] < MIN_TICK_GAP_PX) dense = true;
    xs.push(x);
  }
  if (!dense) return { kind: "ticks", xs };
  const counts = new Array<number>(Math.ceil(view.width / MIN_TICK_GAP_PX)).fill(0);
  for (let i = from; i < to; i++) {
    const column = Math.floor(xAt(view, toMediaTime(keyTimes[i], origin)) / MIN_TICK_GAP_PX);
    if (column >= 0 && column < counts.length) counts[column]++;
  }
  return { kind: "density", counts };
}

export function drawKeyframes(
  ctx: CanvasRenderingContext2D,
  lane: KeyframeLane,
  width: number,
  color: string,
) {
  ctx.clearRect(0, 0, width, KEYFRAME_LANE_HEIGHT);
  ctx.fillStyle = color;
  const bottom = KEYFRAME_LANE_HEIGHT - 1;
  if (lane.kind === "ticks") {
    for (const x of lane.xs)
      ctx.fillRect(x - TICK.width / 2, bottom - TICK.height, TICK.width, TICK.height);
    return;
  }
  const most = Math.max(1, ...lane.counts);
  lane.counts.forEach((count, column) => {
    if (count === 0) return;
    const height = BAND.min + ((BAND.max - BAND.min) * (count - 1)) / Math.max(1, most - 1);
    ctx.fillRect(column * MIN_TICK_GAP_PX, bottom - height, MIN_TICK_GAP_PX - 1, height);
  });
}

// ----- thumbnails ----------------------------------------------------------------------------

export const THUMBNAIL = { width: 64, height: 36, pitch: 65 };

export interface ThumbnailSlot {
  /** Left edge in CSS pixels from the view's left edge. */
  x: number;
  /** The keyframe whose picture fills the slot. */
  keyframe: number;
}

/** One slot per 65 px of the whole timeline, so scrolling keeps each slot on its keyframe and
 *  only the newly visible span needs pictures. */
export function thumbnailSlots(table: FrameTable, view: View, origin: number): ThumbnailSlot[] {
  const span = view.end - view.start;
  if (span <= 0 || view.width <= 0) return [];
  const pxPerSec = view.width / span;
  const left = view.start * pxPerSec;
  const slots: ThumbnailSlot[] = [];
  for (let k = Math.floor(left / THUMBNAIL.pitch); k * THUMBNAIL.pitch < left + view.width; k++) {
    const middle = (k * THUMBNAIL.pitch + THUMBNAIL.width / 2) / pxPerSec;
    const frame = frameAt(table, toCutTime(middle, origin));
    slots.push({ x: k * THUMBNAIL.pitch - left, keyframe: keyframeAtOrBefore(table, frame) });
  }
  return slots;
}

/** Decoded thumbnails by keyframe index, keeping the most recently used up to `limit`. */
export class BitmapCache {
  private readonly bitmaps = new Map<number, ImageBitmap>();

  constructor(private readonly limit: number) {}

  get(key: number): ImageBitmap | undefined {
    const bitmap = this.bitmaps.get(key);
    if (bitmap) {
      this.bitmaps.delete(key);
      this.bitmaps.set(key, bitmap);
    }
    return bitmap;
  }

  has(key: number): boolean {
    return this.bitmaps.has(key);
  }

  set(key: number, bitmap: ImageBitmap) {
    this.bitmaps.get(key)?.close();
    this.bitmaps.delete(key);
    this.bitmaps.set(key, bitmap);
    while (this.bitmaps.size > this.limit) {
      const [oldest, old] = this.bitmaps.entries().next().value as [number, ImageBitmap];
      old.close();
      this.bitmaps.delete(oldest);
    }
  }

  get size() {
    return this.bitmaps.size;
  }

  clear() {
    for (const bitmap of this.bitmaps.values()) bitmap.close();
    this.bitmaps.clear();
  }
}

/** Where thumbnails come from: one cancellable job per picture. */
export interface ThumbnailSource {
  newJobId(): string;
  /** The JPEG of `keyframe`. */
  fetch(jobId: string, keyframe: number): Promise<Blob>;
  cancel(jobId: string): void;
  decode(jpeg: Blob): Promise<ImageBitmap>;
}

/** Fetches the thumbnails in view, a few at a time, and cancels those that left the view. */
export class ThumbnailLoader {
  private wanted: number[] = [];
  private readonly running = new Map<number, string>();
  private readonly failed = new Set<number>();
  private disposed = false;

  constructor(
    private readonly source: ThumbnailSource,
    private readonly cache: BitmapCache,
    private readonly onLoaded: () => void,
    private readonly maxRunning = 2,
  ) {}

  /** The keyframes in view, left to right. Replaces the previous wish. */
  want(keyframes: number[]) {
    this.wanted = [...new Set(keyframes)];
    const keep = new Set(this.wanted);
    for (const [keyframe, jobId] of this.running) {
      if (!keep.has(keyframe)) {
        this.running.delete(keyframe);
        this.source.cancel(jobId);
      }
    }
    this.pump();
  }

  dispose() {
    this.disposed = true;
    for (const jobId of this.running.values()) this.source.cancel(jobId);
    this.running.clear();
  }

  private pump() {
    for (const keyframe of this.wanted) {
      if (this.disposed || this.running.size >= this.maxRunning) return;
      if (this.cache.has(keyframe) || this.running.has(keyframe) || this.failed.has(keyframe)) {
        continue;
      }
      this.start(keyframe);
    }
  }

  private start(keyframe: number) {
    const jobId = this.source.newJobId();
    this.running.set(keyframe, jobId);
    this.source
      .fetch(jobId, keyframe)
      .then((jpeg) => this.source.decode(jpeg))
      .then(
        (bitmap) => {
          if (this.disposed) return bitmap.close();
          this.cache.set(keyframe, bitmap);
          this.onLoaded();
        },
        () => {
          // Cancelled requests may be wanted again later; others are not retried for this file.
          if (this.running.get(keyframe) === jobId) this.failed.add(keyframe);
        },
      )
      .finally(() => {
        if (this.running.get(keyframe) === jobId) this.running.delete(keyframe);
        this.pump();
      });
  }
}

/** Draws `bitmap` centred in a box, keeping its shape. */
function drawContained(
  ctx: CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  x: number,
  width: number,
  height: number,
) {
  const scale = Math.min(width / bitmap.width, height / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.drawImage(bitmap, x + (width - w) / 2, (height - h) / 2, w, h);
}

export function drawThumbnails(
  ctx: CanvasRenderingContext2D,
  slots: ThumbnailSlot[],
  cache: BitmapCache,
  width: number,
  colors: { placeholder: string; canvas: string },
) {
  ctx.clearRect(0, 0, width, THUMBNAIL.height);
  for (const slot of slots) {
    const bitmap = cache.get(slot.keyframe);
    ctx.fillStyle = bitmap ? colors.canvas : colors.placeholder;
    ctx.fillRect(slot.x, 0, THUMBNAIL.width, THUMBNAIL.height);
    if (bitmap) drawContained(ctx, bitmap, slot.x, THUMBNAIL.width, THUMBNAIL.height);
  }
}

// ----- lines across the lanes ---------------------------------------------------------------

export type LineKind = "marker" | "suggested" | "ghost" | "playhead";

export interface Line {
  /** Media seconds. */
  secs: number;
  kind: LineKind;
}

export interface LineColors {
  marker: string;
  suggested: string;
  ghost: string;
  playhead: string;
  halo: string;
  highlight: string;
}

/** Draws the selected part's band and the lines, each with a 1 px halo so it stays visible over
 *  any picture. Ghosts are dotted. With `clear` false, draws over what is there. */
export function drawLines(
  ctx: CanvasRenderingContext2D,
  view: View,
  height: number,
  lines: Line[],
  highlight: { start: number; end: number } | null,
  colors: LineColors,
  { clear = true } = {},
) {
  if (clear) ctx.clearRect(0, 0, view.width, height);
  if (highlight) {
    const from = Math.max(0, xAt(view, highlight.start));
    const to = Math.min(view.width, xAt(view, highlight.end));
    if (to > from) {
      ctx.fillStyle = colors.highlight;
      ctx.fillRect(from, 0, to - from, height);
    }
  }
  for (const line of lines) {
    const x = Math.round(xAt(view, line.secs)) + 0.5;
    if (x < -2 || x > view.width + 2) continue;
    const dotted = line.kind === "ghost";
    ctx.setLineDash(dotted ? [2, 2] : []);
    ctx.lineWidth = 4;
    ctx.strokeStyle = colors.halo;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle =
      line.kind === "marker"
        ? colors.marker
        : line.kind === "suggested"
          ? colors.suggested
          : line.kind === "ghost"
            ? colors.ghost
            : colors.playhead;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

// ----- canvases ------------------------------------------------------------------------------

/** Sizes `canvas` for the screen's pixel density and returns its context in CSS pixels, or null
 *  where canvases cannot draw. */
export function prepareCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
