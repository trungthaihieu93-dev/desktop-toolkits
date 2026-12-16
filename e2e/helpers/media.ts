// Checks on the files the video tools write, made from Node with the app's own video sidecar, so a
// spec proves what is in a file rather than what the screen says about it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const OS: Partial<Record<NodeJS.Platform, string>> = {
  win32: "pc-windows-msvc",
  linux: "unknown-linux-gnu",
  darwin: "apple-darwin",
};
const ARCH: Partial<Record<string, string>> = { x64: "x86_64", arm64: "aarch64" };

/** The bundled video sidecar for this machine: `MEDIA_CORE_FFMPEG_VIDEO` when set (as in CI),
 *  otherwise the one `pnpm ffmpeg:fetch` put in `src-tauri/binaries/`. */
export function videoEngine(): string {
  const fromEnv = process.env.MEDIA_CORE_FFMPEG_VIDEO;
  if (fromEnv) return fromEnv;
  const os = OS[process.platform];
  const arch = ARCH[process.arch];
  if (!os || !arch) throw new Error(`no video sidecar for ${process.platform} ${process.arch}`);
  const ext = process.platform === "win32" ? ".exe" : "";
  const file = path.resolve(
    import.meta.dirname,
    "../../src-tauri/binaries",
    `dtk-ffmpeg-video-${arch}-${os}${ext}`,
  );
  if (!existsSync(file)) throw new Error(`${file} is missing; run pnpm ffmpeg:fetch`);
  return file;
}

function run(args: string[]): { stdout: string; stderr: string; status: number | null } {
  const result = spawnSync(videoEngine(), ["-hide_banner", "-nostdin", ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

export interface Probe {
  /** FFmpeg's demuxer names, such as "matroska,webm" or "mov,mp4,m4a,3gp,3g2,mj2". */
  demuxer: string;
  durationSecs: number | null;
  /** The codec of the first video stream that is not cover art. */
  video: string | null;
  audio: string[];
  coverArt: boolean;
  title: string | null;
}

/** What FFmpeg reads from `file`'s header. */
export function probe(file: string): Probe {
  // With no output FFmpeg exits with an error after printing the input's description.
  const { stderr } = run(["-i", file]);
  const demuxer = /^Input #0, (.+), from /m.exec(stderr)?.[1];
  if (!demuxer) throw new Error(`FFmpeg could not read ${file}:\n${stderr}`);
  const duration = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const streams = [...stderr.matchAll(/^\s*Stream #0:\d+\S*: (Video|Audio): (\w+)(.*)$/gm)];
  const cover = (s: RegExpMatchArray) => s[3].includes("(attached pic)");
  return {
    demuxer,
    durationSecs: duration
      ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
      : null,
    video: streams.find((s) => s[1] === "Video" && !cover(s))?.[2] ?? null,
    audio: streams.filter((s) => s[1] === "Audio").map((s) => s[2]),
    coverArt: streams.some((s) => s[1] === "Video" && cover(s)),
    title: /^\s+title\s*: (.*)$/m.exec(stderr)?.[1]?.trim() ?? null,
  };
}

export interface Packet {
  /** Presentation time in seconds. */
  pts: number;
  key: boolean;
  crc: string;
}

/** Every packet of the first video stream of `file`, in file (decoding) order, read without
 *  decoding. The audio is mapped too, as the app maps it, so times share the cut's zero point. */
export function videoPackets(file: string): Packet[] {
  const { stdout, stderr, status } = run([
    "-loglevel",
    "error",
    "-i",
    file,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-c",
    "copy",
    "-f",
    "framecrc",
    "-",
  ]);
  if (status !== 0) throw new Error(`FFmpeg could not list the packets of ${file}:\n${stderr}`);
  let timebase = 1;
  const packets: Packet[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const tb = /^#tb 0: (\d+)\/(\d+)/.exec(line);
    if (tb) {
      timebase = Number(tb[1]) / Number(tb[2]);
      continue;
    }
    const fields = line.split(",").map((f) => f.trim());
    if (fields.length >= 6 && fields[0] === "0") {
      // framecrc prints the flags (`F=0x0`) only when they are not exactly "keyframe".
      const flags = fields[6]?.startsWith("F=") ? Number.parseInt(fields[6].slice(2), 16) : 1;
      packets.push({ pts: Number(fields[2]) * timebase, key: (flags & 1) === 1, crc: fields[5] });
    }
  }
  return packets;
}
