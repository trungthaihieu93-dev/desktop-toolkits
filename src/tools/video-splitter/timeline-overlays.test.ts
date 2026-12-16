import type { FrameTable } from "@/lib/ipc";
import {
  BitmapCache,
  drawKeyframes,
  drawLines,
  drawThumbnails,
  keyframeLane,
  keyframeTimes,
  rulerTicks,
  THUMBNAIL,
  ThumbnailLoader,
  thumbnailSlots,
  type ThumbnailSource,
  timeAt,
  xAt,
} from "./timeline-overlays";

/** 25 fps for 2 hours with a keyframe every 2 s (3,600 keyframes). */
const long: FrameTable = {
  times: Float64Array.from({ length: 180_000 }, (_, i) => i / 25),
  keyframes: Uint32Array.from({ length: 3_600 }, (_, i) => i * 50),
};

function bitmap(width = 64, height = 36) {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

function recordingContext() {
  const calls: string[] = [];
  const ctx = new Proxy(
    { calls },
    {
      get(_target, prop) {
        if (prop === "calls") return calls;
        return (...args: unknown[]) => calls.push(`${String(prop)}(${args.join(",")})`);
      },
      set() {
        return true;
      },
    },
  );
  return ctx as unknown as CanvasRenderingContext2D & { calls: string[] };
}

describe("positions", () => {
  it("maps times to pixels and back", () => {
    const view = { start: 10, end: 20, width: 500 };
    expect(xAt(view, 15)).toBe(250);
    expect(timeAt(view, 250)).toBe(15);
  });
});

describe("ruler", () => {
  it("labels round times at least 80 px apart, in cut time", () => {
    const ticks = rulerTicks({ start: 0, end: 1_450, width: 900 }, 0);
    expect(ticks.map((t) => t.secs)).toEqual([0, 300, 600, 900, 1_200]);
    const shifted = rulerTicks({ start: 9.5, end: 19.5, width: 500 }, -0.5);
    expect(shifted.map((t) => t.secs)).toEqual([10, 12, 14, 16, 18, 20]);
    expect(shifted[0].x).toBe(0);
  });
});

describe("keyframe lane", () => {
  it("draws one tick per keyframe in view when they are far enough apart", () => {
    const lane = keyframeLane(keyframeTimes(long), { start: 100, end: 110, width: 500 }, 0);
    expect(lane).toEqual({ kind: "ticks", xs: [0, 100, 200, 300, 400, 500] });
  });

  it("shows density instead when ticks would be closer than 3 px", () => {
    const lane = keyframeLane(keyframeTimes(long), { start: 0, end: 7_200, width: 900 }, 0);
    expect(lane.kind).toBe("density");
    if (lane.kind !== "density") return;
    expect(lane.counts).toHaveLength(300);
    expect(lane.counts.reduce((a, b) => a + b, 0)).toBe(3_600);
  });

  it("places ticks on the media timeline when the origins differ", () => {
    const lane = keyframeLane(keyframeTimes(long), { start: 99.5, end: 109.5, width: 500 }, -0.5);
    expect(lane).toEqual({ kind: "ticks", xs: [0, 100, 200, 300, 400, 500] });
  });

  it("draws 2 × 10 px ticks, or bars 2 to 10 px high", () => {
    const ctx = recordingContext();
    drawKeyframes(ctx, { kind: "ticks", xs: [50] }, 100, "teal");
    expect(ctx.calls).toContain("fillRect(49,1,2,10)");
    const band = recordingContext();
    drawKeyframes(band, { kind: "density", counts: [1, 0, 3] }, 9, "teal");
    expect(band.calls).toContain("fillRect(0,9,2,2)");
    expect(band.calls).toContain("fillRect(6,1,2,10)");
  });
});

describe("thumbnail strip", () => {
  it("has a slot every 65 px for the span in view, each on a keyframe", () => {
    // 1,300 px for 1,000 s across the whole timeline: 1.3 px per second, 50 s per slot.
    const slots = thumbnailSlots(long, { start: 0, end: 100, width: 130 }, 0);
    expect(slots.map((s) => s.x)).toEqual([0, 65]);
    // Middle of slot 0 is at 32 px = 24.6 s: frame 615, keyframe 600 (24 s).
    expect(slots[0].keyframe).toBe(600);
    expect(slots.every((s) => s.keyframe % 50 === 0)).toBe(true);
  });

  it("keeps slots on the whole timeline's grid while scrolling", () => {
    const a = thumbnailSlots(long, { start: 0, end: 100, width: 130 }, 0);
    const b = thumbnailSlots(long, { start: 20, end: 120, width: 130 }, 0);
    expect(b[0]).toEqual({ x: -26, keyframe: a[0].keyframe });
  });

  it("draws placeholders until a picture arrives", () => {
    const cache = new BitmapCache(10);
    cache.set(600, bitmap(128, 72));
    const ctx = recordingContext();
    drawThumbnails(
      ctx,
      [
        { x: 0, keyframe: 600 },
        { x: 65, keyframe: 650 },
      ],
      cache,
      130,
      { placeholder: "grey", canvas: "black" },
    );
    expect(ctx.calls.filter((c) => c.startsWith("fillRect"))).toEqual([
      `fillRect(0,0,${THUMBNAIL.width},${THUMBNAIL.height})`,
      `fillRect(65,0,${THUMBNAIL.width},${THUMBNAIL.height})`,
    ]);
    expect(ctx.calls.filter((c) => c.startsWith("drawImage"))).toHaveLength(1);
  });

  it("keeps the most recently used pictures up to its limit", () => {
    const cache = new BitmapCache(2);
    const first = bitmap();
    cache.set(1, first);
    cache.set(2, bitmap());
    cache.get(1);
    cache.set(3, bitmap());
    expect(cache.has(1)).toBe(true);
    expect(cache.has(2)).toBe(false);
    expect(cache.size).toBe(2);
    cache.clear();
    expect(first.close).toHaveBeenCalled();
  });
});

describe("thumbnail loader", () => {
  function source() {
    const pending = new Map<
      string,
      { keyframe: number; resolve: () => void; reject: () => void }
    >();
    let next = 0;
    const s: ThumbnailSource & { pending: typeof pending; cancelled: string[] } = {
      pending,
      cancelled: [],
      newJobId: () => `still-${++next}`,
      fetch: (jobId, keyframe) =>
        new Promise<Blob>((resolve, reject) =>
          pending.set(jobId, {
            keyframe,
            resolve: () => {
              pending.delete(jobId);
              resolve(new Blob());
            },
            reject: () => reject(new Error("cancelled")),
          }),
        ),
      cancel(jobId) {
        s.cancelled.push(jobId);
        pending.get(jobId)?.reject();
        pending.delete(jobId);
      },
      decode: () => Promise.resolve(bitmap()),
    };
    return s;
  }

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("fetches the pictures in view two at a time and redraws as each arrives", async () => {
    const s = source();
    const cache = new BitmapCache(10);
    const onLoaded = vi.fn();
    const loader = new ThumbnailLoader(s, cache, onLoaded);
    loader.want([0, 50, 100]);
    expect([...s.pending.values()].map((p) => p.keyframe)).toEqual([0, 50]);

    s.pending.get("still-1")?.resolve();
    await flush();
    expect(cache.has(0)).toBe(true);
    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect([...s.pending.values()].map((p) => p.keyframe)).toEqual([50, 100]);
  });

  it("cancels requests whose span has left the view and asks only for the new span", async () => {
    const s = source();
    const loader = new ThumbnailLoader(s, new BitmapCache(10), () => {});
    loader.want([0, 50]);
    loader.want([50, 900]);
    expect(s.cancelled).toEqual(["still-1"]);
    await flush();
    expect([...s.pending.values()].map((p) => p.keyframe)).toEqual([50, 900]);
    loader.dispose();
    expect(s.cancelled).toEqual(["still-1", "still-2", "still-3"]);
  });
});

describe("lines", () => {
  it("draws ghosts dotted and every line with a halo", () => {
    const ctx = recordingContext();
    drawLines(
      ctx,
      { start: 0, end: 10, width: 100 },
      60,
      [
        { secs: 5, kind: "marker" },
        { secs: 4, kind: "ghost" },
        { secs: 50, kind: "playhead" },
      ],
      { start: 4, end: 10 },
      {
        marker: "m",
        suggested: "s",
        ghost: "g",
        playhead: "p",
        halo: "h",
        highlight: "hl",
      },
    );
    expect(ctx.calls).toContain("fillRect(40,0,60,60)");
    expect(ctx.calls).toContain("setLineDash(2,2)");
    // Two strokes (halo and line) per line in view; the playhead at 50 s is out of view.
    expect(ctx.calls.filter((c) => c === "stroke()")).toHaveLength(4);
  });
});
