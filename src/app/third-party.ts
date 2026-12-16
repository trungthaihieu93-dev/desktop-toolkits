// Third-party notices. Versions and source links come from the same pin files the sidecars are
// built from, so the About dialog cannot drift from the shipped binaries. Each sidecar links to its
// GitHub release, which carries the exact sources it was built from, as the LGPL requires.
import depsConf from "../../scripts/ffmpeg/ffmpeg-deps.conf?raw";
import ffmpegConf from "../../scripts/ffmpeg/ffmpeg-version.conf?raw";
import dav1dText from "../../src-tauri/resources/licenses/dav1d-license.txt?raw";
import lameText from "../../src-tauri/resources/licenses/lame-lgpl-2.0.txt?raw";
import lgplText from "../../src-tauri/resources/licenses/lgpl-2.1.txt?raw";
import libvpxText from "../../src-tauri/resources/licenses/libvpx-license.txt?raw";
import libvpxPatents from "../../src-tauri/resources/licenses/libvpx-patents.txt?raw";
import opusText from "../../src-tauri/resources/licenses/opus-license.txt?raw";
import svtText from "../../src-tauri/resources/licenses/svt-av1-license.txt?raw";
import svtPatents from "../../src-tauri/resources/licenses/svt-av1-patents.txt?raw";

function value(conf: string, key: string): string {
  const match = new RegExp(`^${key}=(.*)$`, "m").exec(conf);
  return match ? match[1].trim() : "";
}

export const FFMPEG_VERSION = value(ffmpegConf, "FFMPEG_VERSION");
const REPOSITORY = value(ffmpegConf, "FFMPEG_RELEASE_REPOSITORY");
const releaseUrl = (tag: string) => `https://github.com/${REPOSITORY}/releases/tag/${tag}`;

/** The audio sidecar's release: FFmpeg's source, flags and build script. */
export const AUDIO_ENGINE_SOURCE_URL = releaseUrl(
  `ffmpeg-${FFMPEG_VERSION}-${value(ffmpegConf, "FFMPEG_REVISION")}`,
);
/** The video sidecar's release: the sources of FFmpeg and of every library below. */
export const VIDEO_ENGINE_SOURCE_URL = releaseUrl(
  `ffmpeg-video-${FFMPEG_VERSION}-${value(ffmpegConf, "FFMPEG_VIDEO_REVISION")}`,
);
export const LGPL_TEXT = lgplText;

export interface Library {
  name: string;
  version: string;
  licence: string;
  /** Licence and patent texts, as shipped by the library. */
  text: string;
}

/** The libraries built into the video sidecar. */
export const VIDEO_LIBRARIES: Library[] = [
  {
    name: "libvpx",
    version: value(depsConf, "LIBVPX_VERSION"),
    licence: "BSD 3-Clause, with Google's patent grant",
    text: `${libvpxText}\n\n${libvpxPatents}`,
  },
  {
    name: "SVT-AV1",
    version: value(depsConf, "SVTAV1_VERSION"),
    licence: "BSD 3-Clause Clear, with the Alliance for Open Media Patent License 1.0",
    text: `${svtText}\n\n${svtPatents}`,
  },
  {
    name: "dav1d",
    version: value(depsConf, "DAV1D_VERSION"),
    licence: "BSD 2-Clause",
    text: dav1dText,
  },
  {
    name: "Opus",
    version: value(depsConf, "OPUS_VERSION"),
    licence: "BSD 3-Clause",
    text: opusText,
  },
  {
    name: "LAME",
    version: value(depsConf, "LAME_VERSION"),
    licence: "GNU Library General Public License version 2 or later",
    text: lameText,
  },
];
