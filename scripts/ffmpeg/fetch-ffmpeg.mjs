#!/usr/bin/env node
// Puts the bundled FFmpeg sidecars for one target in src-tauri/binaries/, each verified against its
// checksums file:
//   audio: dtk-ffmpeg-<triple>[.exe], scripts/ffmpeg/checksums.sha256, release ffmpeg-<v>-<rev>
//   video: dtk-ffmpeg-video-<triple>[.exe], scripts/ffmpeg/checksums-video.sha256,
//          release ffmpeg-video-<v>-<rev>
//
// Usage:
//   node scripts/ffmpeg/fetch-ffmpeg.mjs [--sidecar audio|video|all] [--target <triple>]
//       Download from the GitHub releases named in ffmpeg-version.conf and verify the checksums.
//       "all" (the default) fetches both. It skips the video sidecar, with a notice, only while
//       checksums-video.sha256 does not exist, that is, before its first release.
//   node scripts/ffmpeg/fetch-ffmpeg.mjs --source-dir <dir> [--sidecar ...] [--target <triple>]
//       Copy from <dir> instead of downloading; still verified.
//   node scripts/ffmpeg/fetch-ffmpeg.mjs --from-file <path> --sidecar audio|video [--target <triple>]
//       Development only: copy any local FFmpeg without verification. Refused in CI. Such a binary
//       (often a GPL build) must never be shipped.
// Options: --checksums <file> (overrides the sidecar's checksums file), --out-dir <dir>.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith("--")) throw new Error(`unexpected argument ${key}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${key} needs a value`);
    args[key.slice(2)] = value;
    i++;
  }
  return args;
}

function readConf(path) {
  const conf = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) conf[match[1]] = match[2];
  }
  return conf;
}

function readChecksums(path) {
  const sums = new Map();
  if (!existsSync(path)) return sums;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (match) sums.set(match[2], match[1]);
  }
  return sums;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function hostTriple() {
  return execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
}

async function download(url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok)
    throw new Error(`download failed: ${response.status} ${response.statusText} for ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

function install(bytes, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  const temp = `${dest}.download`;
  writeFileSync(temp, bytes);
  chmodSync(temp, 0o755);
  rmSync(dest, { force: true });
  renameSync(temp, dest);
}

const SIDECARS = {
  audio: {
    prefix: "dtk-ffmpeg",
    checksums: "checksums.sha256",
    tag: (conf) => `ffmpeg-${conf.FFMPEG_VERSION}-${conf.FFMPEG_REVISION}`,
  },
  video: {
    prefix: "dtk-ffmpeg-video",
    checksums: "checksums-video.sha256",
    tag: (conf) => `ffmpeg-video-${conf.FFMPEG_VERSION}-${conf.FFMPEG_VIDEO_REVISION}`,
  },
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const conf = readConf(join(here, "ffmpeg-version.conf"));
  const target = args.target ?? hostTriple();
  const choice = args.sidecar ?? "all";
  if (choice !== "all" && !SIDECARS[choice]) {
    throw new Error(`unknown sidecar ${choice} (expected audio, video or all)`);
  }
  if (args["from-file"] && choice === "all") {
    throw new Error("--from-file needs --sidecar audio or --sidecar video");
  }
  for (const kind of choice === "all" ? ["audio", "video"] : [choice]) {
    const sidecar = SIDECARS[kind];
    const checksums = resolve(args.checksums ?? join(here, sidecar.checksums));
    if (choice === "all" && kind === "video" && !args.checksums && !existsSync(checksums)) {
      console.log(
        `skipped the video sidecar: ${sidecar.checksums} does not exist yet (no release published)`,
      );
      continue;
    }
    await fetchSidecar(args, conf, target, sidecar, checksums);
  }
}

async function fetchSidecar(args, conf, target, sidecar, checksums) {
  const name = `${sidecar.prefix}-${target}${target.includes("windows") ? ".exe" : ""}`;
  const dest = join(resolve(args["out-dir"] ?? join(root, "src-tauri/binaries")), name);

  if (args["from-file"]) {
    if (process.env.CI) throw new Error("--from-file is for development only and is refused in CI");
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(resolve(args["from-file"]), dest);
    chmodSync(dest, 0o755);
    console.warn(
      `WARNING: installed an UNVERIFIED development FFmpeg at ${dest}.\n` +
        "It may be a GPL build: never ship it. Run without --from-file to get the verified sidecar.",
    );
    return;
  }

  const sums = readChecksums(checksums);
  const expected = sums.get(name);
  if (!expected) {
    throw new Error(
      `no checksum for ${name} in ${checksums}. Run the ffmpeg-build workflow and commit its checksums.`,
    );
  }
  if (existsSync(dest) && sha256(readFileSync(dest)) === expected) {
    console.log(`${dest} is already up to date`);
    return;
  }

  let bytes;
  if (args["source-dir"]) {
    bytes = readFileSync(join(resolve(args["source-dir"]), name));
  } else {
    const repo = conf.FFMPEG_RELEASE_REPOSITORY;
    if (!repo)
      throw new Error("FFMPEG_RELEASE_REPOSITORY is not set in scripts/ffmpeg/ffmpeg-version.conf");
    const tag = sidecar.tag(conf);
    bytes = await download(`https://github.com/${repo}/releases/download/${tag}/${name}`);
  }
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(
      `checksum mismatch for ${name}: got ${actual}, expected ${expected}. Not installed.`,
    );
  }
  install(bytes, dest);
  console.log(`installed ${dest} (${bytes.length} bytes, sha256 verified)`);
}

main().catch((error) => {
  console.error(`fetch-ffmpeg: ${error.message}`);
  process.exit(1);
});
