import { baseName, dirName, formatChannels, formatClock, formatSampleRate } from "./format";

describe("formatClock", () => {
  it("formats minutes and hours with centiseconds", () => {
    expect(formatClock(0)).toBe("0:00.00");
    expect(formatClock(65.026)).toBe("1:05.03");
    expect(formatClock(3_725.4)).toBe("1:02:05.40");
    expect(formatClock(4_361, { centiseconds: false })).toBe("1:12:41");
  });

  it("treats negative times as zero", () => {
    expect(formatClock(-3)).toBe("0:00.00");
  });
});

describe("formatSampleRate and formatChannels", () => {
  it("reads like the design", () => {
    expect(formatSampleRate(44_100)).toBe("44.1 kHz");
    expect(formatSampleRate(22_050)).toBe("22.05 kHz");
    expect(formatSampleRate(48_000)).toBe("48 kHz");
    expect(formatChannels("stereo")).toBe("Stereo");
  });
});

describe("paths", () => {
  it("splits Windows and POSIX paths", () => {
    expect(baseName("C:\\Music\\Live\\concert.mp3")).toBe("concert.mp3");
    expect(baseName("/home/me/concert.mp3")).toBe("concert.mp3");
    expect(dirName("C:\\Music\\Live\\concert.mp3")).toBe("C:\\Music\\Live");
    expect(dirName("/home/me/concert.mp3")).toBe("/home/me");
  });
});
