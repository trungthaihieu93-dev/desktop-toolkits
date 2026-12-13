#!/usr/bin/env node
// Puts the bundled FFmpeg sidecar for one target at src-tauri/binaries/dtk-ffmpeg-<triple>[.exe],
// verified against scripts/ffmpeg/checksums.sha256.
//
// Usage:
//   node scripts/ffmpeg/fetch-ffmpeg.mjs [--target <triple>]
//       Download from the GitHub release named in ffmpeg-version.conf and verify the checksum.
//   node scripts/ffmpeg/fetch-ffmpeg.mjs --source-dir <dir> [--target <triple>]
//       Copy <dir>/dtk-ffmpeg-<triple>[.exe] instead of downloading; still verified.
//   node scripts/ffmpeg/fetch-ffmpeg.mjs --from-file <path> [--target <triple>]
//       Development only: copy any local FFmpeg without verification. Refused in CI. Such a binary
//       (often a GPL build) must never be shipped.
// Options: --checksums <file> (default scripts/ffmpeg/checksums.sha256), --out-dir <dir>.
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const conf = readConf(join(here, "ffmpeg-version.conf"));
  const target = args.target ?? hostTriple();
  const name = `dtk-ffmpeg-${target}${target.includes("windows") ? ".exe" : ""}`;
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

  const sums = readChecksums(resolve(args.checksums ?? join(here, "checksums.sha256")));
  const expected = sums.get(name);
  if (!expected) {
    throw new Error(
      `no checksum for ${name} in checksums.sha256. Run the ffmpeg-build workflow and commit its checksums.`,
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
    const tag = `ffmpeg-${conf.FFMPEG_VERSION}-${conf.FFMPEG_REVISION}`;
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
