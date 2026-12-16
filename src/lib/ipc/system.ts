// System services from Tauri: file dialogs, dropped files, playback URLs, revealing files,
// opening links, app version.
import { getVersion } from "@tauri-apps/api/app";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

/** A URL the webview can play `path` from (allowed once the file was probed). */
export const mediaUrl = (path: string) => convertFileSrc(path);

/** The MP3 splitter's name for {@link mediaUrl}. */
export const audioUrl = mediaUrl;

export type FileDropEvent =
  { kind: "over" } | { kind: "leave" } | { kind: "drop"; paths: string[] };

/** Calls `handler` as files are dragged over or dropped on the window. Resolves to an unsubscribe;
 *  rejects, rather than throwing, when no webview is available. */
export async function onFileDrop(handler: (event: FileDropEvent) => void): Promise<() => void> {
  return getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === "drop") handler({ kind: "drop", paths: payload.paths });
    else if (payload.type === "leave") handler({ kind: "leave" });
    else handler({ kind: "over" });
  });
}

/** Asks the user for one MP3 file. Resolves to its path, or null if cancelled. */
export async function pickMp3File(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "MP3 audio", extensions: ["mp3"] }],
  });
  return typeof picked === "string" ? picked : null;
}

/** Extensions of the containers the video splitter opens. */
export const VIDEO_EXTENSIONS = ["mp4", "m4v", "mov", "mkv", "webm", "avi", "ts", "mts", "m2ts"];

/** Asks the user for one video file. Resolves to its path, or null if cancelled. */
export async function pickVideoFile(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Video", extensions: VIDEO_EXTENSIONS }],
  });
  return typeof picked === "string" ? picked : null;
}

/** Extensions of the audio files the media converter opens, besides the videos. */
export const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus"];

/** Asks the user for one video or audio file. Resolves to its path, or null if cancelled. */
export async function pickMediaFile(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Video or audio", extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS] }],
  });
  return typeof picked === "string" ? picked : null;
}

/** Asks the user for a folder. Resolves to its path, or null if cancelled. */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const picked = await open({ multiple: false, directory: true, defaultPath });
  return typeof picked === "string" ? picked : null;
}

export const revealInFolder = (path: string) => revealItemInDir(path);

export const openExternal = (url: string) => openUrl(url);

export const appVersion = () => getVersion();
