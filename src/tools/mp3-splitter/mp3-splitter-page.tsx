import { CircleX, Music } from "lucide-react";
import { useRef, useState } from "react";
import { PageHeader } from "@/app/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { baseName, formatChannels, formatClock, formatSampleRate } from "@/lib/format";
import { pickMp3File, probeAudio, toAppError, type AppError, type AudioInfo } from "@/lib/ipc";
import { messageFor } from "./error-messages";

type State =
  | { kind: "empty" }
  | { kind: "loading"; path: string }
  | { kind: "ready"; info: AudioInfo }
  | { kind: "error"; error: AppError; info: AudioInfo | null };

function details(info: AudioInfo): string {
  const parts = [
    formatClock(info.durationSecs, { centiseconds: false }),
    formatSampleRate(info.sampleRate),
    info.bitrateKbps ? `${info.bitrateKbps} kb/s` : null,
    formatChannels(info.channelLayout),
    [info.tags.artist, info.tags.album].filter(Boolean).join(" — ") || null,
  ];
  return parts.filter(Boolean).join(" · ");
}

export function Mp3SplitterPage() {
  const [state, setState] = useState<State>({ kind: "empty" });
  // Results for an earlier file are ignored, so a slow probe cannot overwrite a newer one.
  const session = useRef(0);

  async function openFile() {
    const path = await pickMp3File();
    if (!path) return;
    const current = ++session.current;
    const previous =
      state.kind === "ready" ? state.info : state.kind === "error" ? state.info : null;
    setState({ kind: "loading", path });
    try {
      const info = await probeAudio(path);
      if (session.current === current) setState({ kind: "ready", info });
    } catch (error) {
      if (session.current === current)
        setState({ kind: "error", error: toAppError(error), info: previous });
    }
  }

  const info = state.kind === "ready" ? state.info : state.kind === "error" ? state.info : null;
  const message = state.kind === "error" ? messageFor(state.error) : null;

  return (
    <>
      <PageHeader
        title="MP3 Splitter"
        description="Split an MP3 into parts without re-encoding."
        actions={
          <Button variant={info ? "outline" : "default"} onClick={() => void openFile()}>
            Open file…
          </Button>
        }
      />
      <div className="flex flex-col gap-4 overflow-y-auto p-6">
        {message && (
          <Alert role="alert" variant="destructive">
            <CircleX aria-hidden="true" />
            <AlertTitle>{message.title}</AlertTitle>
            <AlertDescription>{message.description}</AlertDescription>
          </Alert>
        )}
        {state.kind === "loading" && (
          <p role="status" className="text-muted-foreground">
            Reading {baseName(state.path)}…
          </p>
        )}
        {info && (
          <section
            aria-label="File details"
            className="flex items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5"
          >
            <Music aria-hidden="true" className="size-4" />
            <span className="font-semibold">{baseName(info.path)}</span>
            <span className="tabular text-muted-foreground">{details(info)}</span>
            {info.tags.title && <span className="sr-only">Title: {info.tags.title}</span>}
            <span className="ml-auto text-xs text-muted-foreground">
              {info.hasCoverArt ? "Has cover art" : "No cover art"}
            </span>
          </section>
        )}
        {state.kind === "empty" && (
          <p className="text-muted-foreground">Open an MP3 file to see its details.</p>
        )}
      </div>
    </>
  );
}
