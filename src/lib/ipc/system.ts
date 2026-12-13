// System services from Tauri plugins: file dialogs, revealing files, opening links, app version.
import { getVersion } from "@tauri-apps/api/app";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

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
