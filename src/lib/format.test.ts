import {
  baseName,
  dirName,
  formatChannels,
  formatClock,
  formatMillis,
  formatSampleRate,
  formatSize,
  parseClock,
} from "./format";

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

describe("formatMillis and parseClock", () => {
  it("formats video times with milliseconds", () => {
    expect(formatMillis(0)).toBe("0:00:00.000");
    expect(formatMillis(723.4)).toBe("0:12:03.400");
    expect(formatMillis(508.733, { hours: false })).toBe("8:28.733");
    expect(formatMillis(3_725.0004, { hours: false })).toBe("1:02:05.000");
    expect(formatMillis(-1)).toBe("0:00:00.000");
  });

  it("reads typed times and refuses anything else", () => {
    expect(parseClock("0:08:01.267")).toBeCloseTo(481.267, 6);
    expect(parseClock("8:01.5")).toBeCloseTo(481.5, 6);
    expect(parseClock(" 12.25 ")).toBe(12.25);
    expect(parseClock("1:60")).toBeNull();
    expect(parseClock("0:61:00")).toBeNull();
    expect(parseClock("abc")).toBeNull();
    expect(parseClock("")).toBeNull();
  });
});

describe("formatSize", () => {
  it("formats sizes in decimal units with one decimal", () => {
    expect(formatSize(0)).toBe("0 bytes");
    expect(formatSize(512)).toBe("512 bytes");
    expect(formatSize(48_200)).toBe("48.2 kB");
    expect(formatSize(182_400_000)).toBe("182.4 MB");
    expect(formatSize(999_999)).toBe("1.0 MB");
    expect(formatSize(1_500_000_000)).toBe("1.5 GB");
  });
});
