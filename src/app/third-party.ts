// Third-party notices. FFmpeg's version and source come from the same pin file the sidecar is
// built from, so the About dialog cannot drift from the shipped binary.
import ffmpegConf from "../../scripts/ffmpeg/ffmpeg-version.conf?raw";
import lgplText from "../../src-tauri/resources/licenses/lgpl-2.1.txt?raw";

function confValue(key: string): string {
  const match = new RegExp(`^${key}=(.*)$`, "m").exec(ffmpegConf);
  return match ? match[1].trim() : "";
}

export const FFMPEG_VERSION = confValue("FFMPEG_VERSION");
export const FFMPEG_SOURCE_URL = confValue("FFMPEG_SOURCE_URL");
export const LGPL_TEXT = lgplText;
