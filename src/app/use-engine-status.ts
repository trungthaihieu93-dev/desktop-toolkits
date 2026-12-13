import { useEffect, useState } from "react";
import { engineStatus, toAppError } from "@/lib/ipc";

export type EngineState =
  | { kind: "checking" }
  | { kind: "available"; version: string | null }
  | { kind: "unavailable"; detail: string | null };

/** Checks the bundled media engine once, when the app starts. */
export function useEngineStatus(): EngineState {
  const [state, setState] = useState<EngineState>({ kind: "checking" });
  useEffect(() => {
    let current = true;
    engineStatus()
      .then((status) => {
        if (!current) return;
        setState(
          status.available
            ? { kind: "available", version: status.version }
            : { kind: "unavailable", detail: status.detail },
        );
      })
      .catch((error: unknown) => {
        if (current) setState({ kind: "unavailable", detail: toAppError(error).message });
      });
    return () => {
      current = false;
    };
  }, []);
  return state;
}
