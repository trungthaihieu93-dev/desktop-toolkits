import type { EngineKind } from "@/lib/ipc";
import type { EngineState } from "./use-engine-status";

/** Words for each engine's states, as the shell shows them (`.design/screens/app-shell.md` and
 *  the app-shell delta in `.design/screens/video-splitter.md`). */
const TEXT: Record<EngineKind, { title: string; checking: string; unavailable: string }> = {
  audio: {
    title: "Media engine unavailable",
    checking: "Starting the media engine",
    unavailable: "The media engine is unavailable",
  },
  video: {
    title: "Video engine unavailable",
    checking: "Checking the video engine",
    unavailable: "The video engine is unavailable",
  },
};

export const engineTitle = (engine: EngineKind) => TEXT[engine].title;

/** What a tool's card or page says while its engine is checked, without the trailing ellipsis. */
export const engineChecking = (engine: EngineKind) => TEXT[engine].checking;

/** Why a tool cannot be opened, for its tooltip; `null` when it can. */
export function blockedReason(engine: EngineKind, state: EngineState): string | null {
  if (state.kind === "available") return null;
  if (state.kind === "checking") return `${TEXT[engine].checking}…`;
  return state.missingLibrary
    ? `Unavailable: needs ${state.missingLibrary}`
    : TEXT[engine].unavailable;
}

/** The package name to install for a library file, such as "libva" for "libva.so.2". */
export const packageOf = (library: string) => library.replace(/\.so(\.\d+)*$/, "");
