import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for wavesurfer that, like the real one, refuses to zoom before its audio is decoded.
const fake = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const state = { decoded: false };
  const ws = {
    on: (event: string, fn: (...args: unknown[]) => void) => handlers.set(event, fn),
    zoom: vi.fn(() => {
      if (!state.decoded) throw new Error("No audio loaded");
    }),
    setOptions: vi.fn(),
    destroy: vi.fn(),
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

vi.mock("wavesurfer.js", () => ({ default: { create: () => fake.ws } }));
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
    fake.handlers.clear();
    fake.ws.zoom.mockClear();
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
});
