import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for wavesurfer that, like the real one, refuses to zoom before its audio is decoded.
const fake = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const state = {
    decoded: false,
    time: 0,
    media: null as HTMLMediaElement | null,
    options: null as Record<string, unknown> | null,
  };
  const ws = {
    on: (event: string, fn: (...args: unknown[]) => void) => handlers.set(event, fn),
    zoom: vi.fn(() => {
      if (!state.decoded) throw new Error("No audio loaded");
    }),
    setOptions: vi.fn(),
    destroy: vi.fn(),
    getDuration: () => 100,
    getWidth: () => 500,
    getScroll: () => 1_000,
    getWrapper: () => ({ clientWidth: 5_000 }),
    getCurrentTime: () => state.time,
    setTime: vi.fn((t: number) => (state.time = t)),
    pause: vi.fn(),
    getMediaElement: () => state.media,
    setMediaElement: vi.fn((media: HTMLMediaElement) => {
      state.media = media;
      state.time = 0;
    }),
  };
  return {
    handlers,
    state,
    ws,
    decode() {
      state.decoded = true;
      handlers.get("decode")?.(10);
    },
  };
});

vi.mock("wavesurfer.js", () => ({
  default: {
    create: (options: Record<string, unknown>) => {
      fake.state.options = options;
      fake.state.media = (options.media as HTMLMediaElement | undefined) ?? null;
      return fake.ws;
    },
  },
}));
vi.mock("wavesurfer.js/plugins/regions", () => ({
  default: { create: () => ({ on: vi.fn(), getRegions: () => [], addRegion: vi.fn() }) },
}));

const { createWaveform, maxZoom } = await import("./waveform-adapter");

const callbacks = {
  onTime: vi.fn(),
  onPlayingChange: vi.fn(),
  onMarkerMoved: vi.fn(),
  onMarkerSelected: vi.fn(),
  onError: vi.fn(),
  onView: vi.fn(),
  onDrag: vi.fn(),
};

function open() {
  return createWaveform(
    document.createElement("div"),
    { url: "asset://a.mp3", peaks: [0, 1], duration: 10 },
    callbacks,
  );
}

describe("waveform adapter", () => {
  beforeEach(() => {
    fake.state.decoded = false;
    fake.state.time = 0;
    fake.handlers.clear();
    fake.ws.zoom.mockClear();
    callbacks.onView.mockClear();
  });

  it("holds a zoom asked for before the audio is decoded and applies the latest one after", () => {
    const waveform = open();
    expect(() => waveform.zoom(50)).not.toThrow();
    waveform.zoom(80);
    expect(fake.ws.zoom).not.toHaveBeenCalled();

    fake.decode();
    expect(fake.ws.zoom).toHaveBeenCalledTimes(1);
    expect(fake.ws.zoom).toHaveBeenCalledWith(80);
  });

  it("zooms at once after the audio is decoded", () => {
    const waveform = open();
    fake.decode();
    waveform.zoom(120);
    expect(fake.ws.zoom).toHaveBeenCalledWith(120);
  });

  it("bounds zoom so the waveform stays drawable for long files", () => {
    expect(maxZoom(10)).toBe(1_000);
    expect(maxZoom(10_000)).toBe(800);
    expect(maxZoom(1e9)).toBe(1);
  });

  it("plays an audio element it creates from the URL", () => {
    open();
    expect(fake.state.options).toMatchObject({ url: "asset://a.mp3", media: undefined });
  });

  it("drives a video element it is given, keeping that element's source", () => {
    const video = document.createElement("video");
    video.src = "http://asset.localhost/talk.mkv";
    createWaveform(
      document.createElement("div"),
      { media: video, peaks: [0, 0], duration: 100 },
      callbacks,
      { dragToSeek: true },
    );
    expect(fake.state.options).toMatchObject({
      media: video,
      url: "http://asset.localhost/talk.mkv",
      dragToSeek: true,
    });
    expect(video.getAttribute("src")).toBe("http://asset.localhost/talk.mkv");
  });

  it("reports the span in view on scroll, zoom and redraw", () => {
    open();
    fake.handlers.get("scroll")?.(10, 20, 100, 600);
    expect(callbacks.onView).toHaveBeenLastCalledWith({ start: 10, end: 20, width: 500 });
    // 5,000 px for 100 s, scrolled by 1,000 px, 500 px wide: 20 s to 30 s.
    fake.handlers.get("zoom")?.(50);
    expect(callbacks.onView).toHaveBeenLastCalledWith({ start: 20, end: 30, width: 500 });
    callbacks.onView.mockClear();
    fake.handlers.get("redraw")?.();
    expect(callbacks.onView).toHaveBeenCalledTimes(1);
  });

  it("moves its clock to another element without moving the playhead", () => {
    const waveform = open();
    fake.state.time = 42;
    const audio = document.createElement("audio");
    waveform.setMedia(audio);
    expect(fake.ws.setMediaElement).toHaveBeenCalledWith(audio);
    expect(fake.ws.setTime).toHaveBeenLastCalledWith(42);
    fake.ws.setMediaElement.mockClear();
    waveform.setMedia(audio);
    expect(fake.ws.setMediaElement).not.toHaveBeenCalled();
  });

  it("reports playhead drags", () => {
    open();
    fake.handlers.get("dragstart")?.(0.1);
    fake.handlers.get("dragend")?.(0.2);
    expect(callbacks.onDrag.mock.calls).toEqual([[true], [false]]);
  });
});
