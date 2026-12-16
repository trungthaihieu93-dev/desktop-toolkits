// Whether the webview can play a video, decided from the preview's own events rather than
// canPlayType, which reports support for decoders that are missing (researcher-02 Q1, Q3).

/** How long the preview has to show a picture. */
export const PLAYABILITY_TIMEOUT_MS = 10_000;

export type Playability = "playable" | "unplayable";

/** Resolves once `video` shows a picture (`loadeddata` with `videoWidth > 0`) or cannot: an
 *  `error`, a picture without width (the engine dropped the video track), or no picture within
 *  `timeoutMs`. Resolves to "unplayable" at once if `signal` aborts, and stops listening. */
export function checkPlayability(
  video: HTMLVideoElement,
  signal: AbortSignal,
  timeoutMs = PLAYABILITY_TIMEOUT_MS,
): Promise<Playability> {
  return new Promise((resolve) => {
    const finish = (result: Playability) => {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onLoaded = () => finish(video.videoWidth > 0 ? "playable" : "unplayable");
    const onError = () => finish("unplayable");
    const onAbort = () => finish("unplayable");
    const timer = setTimeout(() => finish("unplayable"), timeoutMs);
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort);
    if (video.error) return onError();
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return onLoaded();
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("error", onError);
  });
}

export type Platform = "windows" | "macos" | "linux";

export function platformOf(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Mac OS X|Macintosh/i.test(userAgent)) return "macos";
  return "linux";
}

/** Audio codecs each webview plays (researcher-02 Q3). A dropped audio track cannot be detected
 *  reliably, so this list decides. On Linux, AAC needs gst-libav, which a minimal install lacks;
 *  the audio-only clock is used only when the video did not play, so AAC is not counted there. */
const AUDIO_CODECS: Record<Platform, string[]> = {
  windows: ["aac", "mp3", "opus", "vorbis", "flac"],
  macos: ["aac", "mp3", "opus", "vorbis", "flac", "ac3", "eac3"],
  linux: ["mp3", "opus", "vorbis", "flac"],
};

/** Whether `codec` (FFmpeg's name, as probed) plays in this webview without its video. */
export function audioPreviewable(codec: string, platform: Platform): boolean {
  return codec.startsWith("pcm_") || AUDIO_CODECS[platform].includes(codec);
}
