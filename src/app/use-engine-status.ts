import { useEffect, useState } from "react";
import { engineStatus, toAppError, type EngineKind } from "@/lib/ipc";

export type EngineState =
  | { kind: "checking" }
  | { kind: "available"; version: string | null }
  | { kind: "unavailable"; detail: string | null; missingLibrary: string | null };

export type EngineStates = Record<EngineKind, EngineState>;

const ENGINES: EngineKind[] = ["audio", "video"];

/** Checks each bundled media engine once, when the app starts. The checks are independent: one
 *  engine's answer is used as soon as it arrives, whatever the other one does. */
export function useEngineStatus(): EngineStates {
  const [states, setStates] = useState<EngineStates>({
    audio: { kind: "checking" },
    video: { kind: "checking" },
  });
  useEffect(() => {
    let current = true;
    const settle = (engine: EngineKind, state: EngineState) => {
      if (current) setStates((previous) => ({ ...previous, [engine]: state }));
    };
    for (const engine of ENGINES) {
      engineStatus(engine)
        .then((status) =>
          settle(
            engine,
            status.available
              ? { kind: "available", version: status.version }
              : {
                  kind: "unavailable",
                  detail: status.detail,
                  missingLibrary: status.missingLibrary,
                },
          ),
        )
        .catch((error: unknown) =>
          settle(engine, {
            kind: "unavailable",
            detail: toAppError(error).message,
            missingLibrary: null,
          }),
        );
    }
    return () => {
      current = false;
    };
  }, []);
  return states;
}

/** The state a tool needing `engine` sees; a tool that needs no engine (`null`) is always available. */
export function engineFor(engines: EngineStates, engine: EngineKind | null): EngineState {
  return engine === null ? { kind: "available", version: null } : engines[engine];
}

/** Titles of the tools that do not need `engine` and can be used now, for "The MP3 Splitter still
 *  works." when `engine` is unavailable. */
export function stillWorking(
  tools: { title: string; engine: EngineKind | null }[],
  engines: EngineStates,
  engine: EngineKind,
): string[] {
  return tools
    .filter((t) => t.engine !== engine && engineFor(engines, t.engine).kind === "available")
    .map((t) => t.title);
}
