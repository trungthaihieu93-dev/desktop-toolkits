// Test helper: answers Tauri IPC calls from a table of handlers. An unexpected command fails the
// test loudly instead of hanging.
import { mockIPC } from "@tauri-apps/api/mocks";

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

export const engineAvailable = () => ({
  available: true,
  version: "ffmpeg version 9.1",
  detail: null,
});
export const engineMissing = () => ({
  available: false,
  version: null,
  detail: "dtk-ffmpeg.exe is missing",
});
