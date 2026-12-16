import type { EncoderSupport, MediaInfo } from "@/lib/ipc";
import {
  audioCodecs,
  codecState,
  copiedCodecs,
  formatRows,
  mp4Works,
  outputKinds,
  pairedAudio,
  remuxCandidates,
  remuxNote,
  resolutionAllowed,
  resolutionHelp,
  videoCodecs,
  type EncoderCheck,
} from "./format-options";

const clip: MediaInfo = {
  path: "D:\\Videos\\clip.mkv",
  container: "mkv",
  demuxer: "matroska",
  durationSecs: 754.567,
  bitrateKbps: 6_000,
  video: {
    index: 0,
    codec: "h264",
    profile: "High",
    width: 1920,
    height: 1080,
    pixelFormat: "yuv420p",
    bitDepth: 8,
    frameRate: 25,
  },
  audio: [{ index: 1, codec: "aac", sampleRate: 48_000, channelLayout: "stereo" }],
  otherStreamCount: 1,
  tags: { title: null, artist: null, album: null },
  hasCoverArt: false,
  coverArtStream: null,
};

const song: MediaInfo = {
  ...clip,
  path: "D:\\Music\\song.flac",
  container: "flac",
  demuxer: "flac",
  video: null,
  audio: [{ index: 0, codec: "flac", sampleRate: 44_100, channelLayout: "stereo" }],
  otherStreamCount: 0,
  tags: { title: "Song", artist: "Band", album: null },
  hasCoverArt: true,
  coverArtStream: 1,
};

const mediaFoundation = { kind: "mediaFoundation", hardware: true } as const;
const support = (h264: EncoderSupport["h264"], hevc: EncoderSupport["hevc"]): EncoderCheck => ({
  kind: "checked",
  support: { h264, hevc },
});
const available = (codec: "h264" | "hevc") =>
  ({
    state: "available",
    encoder: { codec, ffmpegName: `${codec}_mf`, framework: mediaFoundation },
  }) as const;

describe("output kinds and formats", () => {
  it("offers video and audio output for a video, audio only for an audio file", () => {
    expect(outputKinds(clip)).toEqual(["video", "audio"]);
    expect(outputKinds(song)).toEqual(["audio"]);
  });

  it("lists the remuxes first, marked lossless, then MP4, WebM and MKV", () => {
    const rows = formatRows(clip, "video", [
      { container: "mp4", leftOut: ["1 other stream (subtitles or data)"] },
    ]);
    expect(rows.map((r) => r.title)).toEqual(["Remux to MP4", "MP4", "WebM", "MKV"]);
    expect(rows.map((r) => r.lossless)).toEqual([true, false, false, false]);
    expect(rows[0].caption).toBe(
      "Copies H.264 and AAC unchanged. Leaves out: 1 other stream (subtitles or data).",
    );
    expect(rows[1].caption).toBe("H.264 or HEVC video, AAC audio. Plays almost anywhere.");
  });

  it("asks about remuxes only to containers other than the source's", () => {
    expect(remuxCandidates(clip)).toEqual(["mp4", "webm"]);
    expect(remuxCandidates({ ...clip, container: "mp4" })).toEqual(["mkv", "webm"]);
    expect(remuxCandidates(song)).toEqual(["m4a", "mp3", "opus", "mkv"]);
  });

  it("offers no remux rows for audio taken out of a video", () => {
    const rows = formatRows(clip, "audio", [{ container: "mp4", leftOut: [] }]);
    expect(rows.map((r) => r.title)).toEqual(["MP3", "AAC (M4A)", "WAV", "FLAC", "Opus"]);
  });

  it("says which audio formats keep the cover art when the source has it", () => {
    const rows = formatRows(song, "audio", []);
    expect(rows.map((r) => r.caption)).toEqual([
      "Keeps tags and cover art.",
      "Keeps tags and cover art.",
      "Keeps tags.",
      "Keeps tags and cover art.",
      "Keeps tags.",
    ]);
    expect(formatRows(clip, "audio", [])[0].caption).toBe("Plays everywhere.");
  });

  it("explains a chosen remux with the copied codecs and what it leaves out", () => {
    expect(copiedCodecs(clip)).toBe("H.264 and AAC");
    expect(remuxNote(clip, { container: "mp4", leftOut: ["1 other stream"] })).toBe(
      "copies the H.264 video and AAC audio unchanged, so codec, resolution and quality don't apply. It takes seconds and loses nothing. Leaves out: 1 other stream.",
    );
    expect(remuxNote(song, { container: "mkv", leftOut: [] })).toBe(
      "copies the FLAC audio unchanged, so quality doesn't apply. It takes seconds and loses nothing.",
    );
  });
});

describe("codecs", () => {
  it("lists each format's video and audio codecs and pairs audio as media-core does", () => {
    expect(videoCodecs("mp4")).toEqual(["h264", "hevc"]);
    expect(videoCodecs("webm")).toEqual(["vp9", "av1"]);
    expect(videoCodecs("mkv")).toEqual(["h264", "hevc", "vp9", "av1"]);
    expect(audioCodecs("mkv")).toEqual(["aac", "opus"]);
    expect(pairedAudio("mkv", "vp9")).toBe("opus");
    expect(pairedAudio("mkv", "h264")).toBe("aac");
    expect(pairedAudio("mp4", "hevc")).toBe("aac");
  });

  it("always offers the bundled VP9 and AV1 encoders", () => {
    expect(codecState("vp9", { kind: "checking" }, {})).toEqual({
      kind: "available",
      encoder: "libvpx",
    });
    expect(codecState("av1", { kind: "unchecked" }, {})).toEqual({
      kind: "available",
      encoder: "SVT-AV1",
    });
  });

  it("waits for the encoder check, then for whether the encoder suits the file", () => {
    expect(codecState("h264", { kind: "checking" }, {}).kind).toBe("checking");
    const checked = support(available("h264"), available("hevc"));
    expect(codecState("h264", checked, {}).kind).toBe("checking");
    expect(codecState("h264", checked, { h264: { kind: "fits" } })).toEqual({
      kind: "available",
      encoder: "Media Foundation",
    });
  });

  it("gives the reason for a missing encoder, an unsuitable one and an inconclusive check", () => {
    const check = support(
      { state: "unavailable", reason: "No H.264 encoder on this computer" },
      { state: "unknown", reason: "The HEVC encoder is busy" },
    );
    expect(codecState("h264", check, {})).toEqual({
      kind: "unavailable",
      reason: "No H.264 encoder on this computer.",
    });
    expect(codecState("hevc", check, {})).toEqual({
      kind: "inconclusive",
      reason: "The check was inconclusive: the HEVC encoder is busy.",
    });
    const unsuitable = codecState("hevc", support(available("h264"), available("hevc")), {
      hevc: {
        kind: "unsuitable",
        reason: "This video is 10-bit; the Media Foundation path encodes 8-bit only",
      },
    });
    expect(unsuitable).toEqual({
      kind: "unsuitable",
      reason: "This video is 10-bit; the Media Foundation path encodes 8-bit only.",
    });
    expect(
      codecState(
        "h264",
        {
          kind: "failed",
          error: { code: "engineUnavailable", message: "The engine could not start", detail: null },
        },
        {},
      ),
    ).toEqual({ kind: "unavailable", reason: "The engine could not start." });
  });

  it("knows whether any MP4 encoder works once the check settles", () => {
    expect(mp4Works({ kind: "checking" }, {})).toBeNull();
    const none = support(
      { state: "unavailable", reason: "no" },
      { state: "unknown", reason: "busy" },
    );
    expect(mp4Works(none, {})).toBe(false);
    const one = support(available("h264"), { state: "unavailable", reason: "no" });
    expect(mp4Works(one, {})).toBeNull();
    expect(mp4Works(one, { h264: { kind: "fits" } })).toBe(true);
    expect(mp4Works(one, { h264: { kind: "unsuitable", reason: "10-bit" } })).toBe(false);
  });
});

describe("resolution", () => {
  it("never upscales: options above the source's height are refused and explained", () => {
    expect(resolutionAllowed("p1080", 720)).toBe(false);
    expect(resolutionAllowed("p2160", 720)).toBe(false);
    expect(resolutionAllowed("p720", 720)).toBe(true);
    expect(resolutionAllowed("source", 360)).toBe(true);
    expect(resolutionHelp(720)).toBe(
      "Never upscaled: 1080p and 2160p are above the source's 720p. The aspect ratio is kept.",
    );
    expect(resolutionHelp(1080)).toBe(
      "Never upscaled: 2160p is above the source's 1080p. The aspect ratio is kept.",
    );
    expect(resolutionHelp(2160)).toBe("The aspect ratio is kept.");
  });
});
