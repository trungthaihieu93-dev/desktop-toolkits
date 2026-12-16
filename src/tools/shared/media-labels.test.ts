import { codecLabel, containerLabel } from "./media-labels";

describe("media labels", () => {
  it("labels codecs and containers as the designs do", () => {
    expect(codecLabel("mpeg2video")).toBe("MPEG-2");
    expect(codecLabel("pcm_s16le")).toBe("PCM");
    expect(codecLabel("theora")).toBe("THEORA");
    expect(containerLabel("webm")).toBe("WebM");
    expect(containerLabel("ts")).toBe("TS");
  });
});
