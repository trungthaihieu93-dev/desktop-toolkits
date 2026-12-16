// Test helper: answers Tauri IPC calls from a table of handlers. An unexpected command fails the
// test loudly instead of hanging.
import { mockIPC } from "@tauri-apps/api/mocks";
import type { EngineKind } from "@/lib/ipc";

type Handler = (args: Record<string, unknown>) => unknown;

export function mockTauri(handlers: Record<string, Handler>) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    const handler = handlers[cmd];
    if (!handler) throw new Error(`unexpected IPC command in test: ${cmd}`);
    return handler(args);
  });
  return calls;
}

// engine_status answers. Each handler answers for any engine kind; `engines` answers per kind.
export const engineAvailable = () => ({
  available: true,
  version: "ffmpeg version 9.1",
  detail: null,
  missingLibrary: null,
});
export const engineMissing = () => ({
  available: false,
  version: null,
  detail: "dtk-ffmpeg.exe is missing",
  missingLibrary: null,
});
export const engineMissingLibrary = () => ({
  available: false,
  version: null,
  detail: "the video engine needs the system library libva.so.2",
  missingLibrary: "libva.so.2",
});
/** Never answers, like an engine whose check is still running. */
export const engineChecking = () => new Promise(() => {});

/** An engine_status handler answering per engine kind; kinds not given are available. */
export function engines(answers: Partial<Record<EngineKind, Handler>>): Handler {
  return (args) => (answers[args.kind as EngineKind] ?? engineAvailable)(args);
}
