import { audioPreviewable, checkPlayability, platformOf } from "./playability";

function video({ width = 0, readyState = 0 } = {}) {
  const el = document.createElement("video");
  Object.defineProperty(el, "videoWidth", { configurable: true, get: () => width });
  Object.defineProperty(el, "readyState", { configurable: true, get: () => readyState });
  return el;
}

describe("playability", () => {
  afterEach(() => vi.useRealTimers());

  it("is playable when the first picture loads with a width", async () => {
    const el = video({ width: 1920 });
    const result = checkPlayability(el, new AbortController().signal);
    el.dispatchEvent(new Event("loadeddata"));
    expect(await result).toBe("playable");
  });

  it("is not playable when the picture has no width, as when the video track is dropped", async () => {
    const el = video({ width: 0 });
    const result = checkPlayability(el, new AbortController().signal);
    el.dispatchEvent(new Event("loadeddata"));
    expect(await result).toBe("unplayable");
  });

  it("is not playable after a media error", async () => {
    const el = video();
    const result = checkPlayability(el, new AbortController().signal);
    el.dispatchEvent(new Event("error"));
    expect(await result).toBe("unplayable");
  });

  it("is not playable when no picture comes within ten seconds", async () => {
    vi.useFakeTimers();
    const el = video({ width: 640 });
    let settled: string | null = null;
    void checkPlayability(el, new AbortController().signal).then((r) => (settled = r));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe("unplayable");
    // A late picture changes nothing.
    el.dispatchEvent(new Event("loadeddata"));
    expect(settled).toBe("unplayable");
  });

  it("decides at once when the picture is already there", async () => {
    const el = video({ width: 320, readyState: 2 });
    expect(await checkPlayability(el, new AbortController().signal)).toBe("playable");
  });

  it("stops when the check is abandoned", async () => {
    const controller = new AbortController();
    const result = checkPlayability(video({ width: 320 }), controller.signal);
    controller.abort();
    expect(await result).toBe("unplayable");
  });
});

describe("audio previewability", () => {
  it("follows each system's allowlist of probed codecs", () => {
    expect(audioPreviewable("aac", "windows")).toBe(true);
    expect(audioPreviewable("aac", "linux")).toBe(false);
    expect(audioPreviewable("opus", "linux")).toBe(true);
    expect(audioPreviewable("ac3", "windows")).toBe(false);
    expect(audioPreviewable("ac3", "macos")).toBe(true);
    expect(audioPreviewable("pcm_s16le", "linux")).toBe(true);
    expect(audioPreviewable("mp2", "windows")).toBe(false);
  });

  it("reads the system from the user agent", () => {
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/158")).toBe("windows");
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macos");
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
  });
});
