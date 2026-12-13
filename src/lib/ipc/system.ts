// System services from Tauri: file dialogs, dropped files, playback URLs, revealing files,
// opening links, app version.
import { getVersion } from "@tauri-apps/api/app";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

/** A URL the webview can play `path` from (allowed once the file was probed). */
export const audioUrl = (path: string) => convertFileSrc(path);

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

/** Asks the user for a folder. Resolves to its path, or null if cancelled. */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const picked = await open({ multiple: false, directory: true, defaultPath });
  return typeof picked === "string" ? picked : null;
}

export const revealInFolder = (path: string) => revealItemInDir(path);

export const openExternal = (url: string) => openUrl(url);

export const appVersion = () => getVersion();
