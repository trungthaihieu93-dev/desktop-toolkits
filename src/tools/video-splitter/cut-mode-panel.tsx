import { Loader2, TriangleAlert } from "lucide-react";
import { useRef } from "react";
import type { Container, CutMode, PreciseFallback, Reencode } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import type { EncoderCheck } from "./video-splitter-reducer";

const CODEC_LABELS: Record<string, string> = {
  h264: "H.264",
  hevc: "HEVC",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  mpeg2video: "MPEG-2",
  mpeg4: "MPEG-4",
  mpeg1video: "MPEG-1",
  prores: "ProRes",
  aac: "AAC",
  mp3: "MP3",
  mp2: "MP2",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  ac3: "AC-3",
  eac3: "E-AC-3",
  dts: "DTS",
};

/** How a codec is named on screen: "H.264", "MPEG-2", "AAC". */
export function codecLabel(codec: string): string {
  if (codec.startsWith("pcm_")) return "PCM";
  return CODEC_LABELS[codec] ?? codec.toUpperCase();
}

/** How a container is named on screen: "MKV", "WebM", "TS". */
export function containerLabel(container: Container): string {
  return container === "webm" ? "WebM" : container.toUpperCase();
}

interface CutModePanelProps {
  cutMode: CutMode;
  onCutModeChange: (mode: CutMode) => void;
  /** The source's container, which lossless parts keep. */
  container: Container;
  /** The source's video codec, FFmpeg's name. */
  videoCodec: string;
  /** How far each moved cut starts before its marker, in seconds (lossless). */
  shifts: number[];
  encoders: EncoderCheck;
  /** Whether a precise cut waits for the encoder check. */
  waitsForEncoders: boolean;
  /** Why a precise cut cannot run yet, from the plan. */
  needsChoice: string | null;
  reencode: Reencode | null;
  fallback: PreciseFallback;
  onFallbackChoice: (choice: "webm" | "lossless") => void;
}

const MODES: { mode: CutMode; label: string }[] = [
  { mode: "lossless", label: "Lossless" },
  { mode: "precise", label: "Precise" },
];

function encoderName(reencode: Reencode): string {
  const video = reencode.video;
  if (video.kind === "vp9") return "VP9 encoder (libvpx-vp9)";
  if (video.kind === "av1") return "AV1 encoder (SVT-AV1)";
  return `${codecLabel(video.encoder.codec)} encoder (${video.encoder.ffmpegName})`;
}

function plural(n: number, one: string, many: string) {
  return n === 1 ? one : many;
}

function losslessCaption(shifts: number[], container: Container): string {
  const moved = shifts.filter((s) => s > 0);
  const most = moved.length > 0 ? Math.max(...moved).toFixed(2) : null;
  const moves = most
    ? `, so ${moved.length} ${plural(moved.length, "cut moves", "cuts move")} earlier, by up to ${most} s`
    : "";
  return `Copies video and audio without re-encoding. Each part starts on the keyframe at or before its marker${moves}. Parts stay ${containerLabel(container)}.`;
}

const PRECISE_COST =
  "so it starts on its marker's frame. Takes longer and slightly reduces quality.";

export function CutModePanel(props: CutModePanelProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const label = codecLabel(props.videoCodec);

  function choose(mode: CutMode, focus: boolean) {
    props.onCutModeChange(mode);
    if (focus) buttons.current[MODES.findIndex((m) => m.mode === mode)]?.focus();
  }

  let body: React.ReactNode;
  if (props.cutMode === "lossless") {
    body = (
      <p className="text-xs text-muted-foreground">
        {losslessCaption(props.shifts, props.container)}
      </p>
    );
  } else if (props.waitsForEncoders && props.encoders.kind === "checking") {
    body = (
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        Checking encoders…
      </p>
    );
  } else if (props.needsChoice) {
    const support =
      props.encoders.kind === "checked" &&
      (props.videoCodec === "h264" || props.videoCodec === "hevc")
        ? props.encoders.support[props.videoCodec]
        : null;
    const unsuitable = support?.state === "available";
    body = (
      <div role="alert" className="flex gap-2 rounded-md border border-warning/40 p-2.5">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="flex flex-col gap-1.5">
          <strong className="text-[13px]">
            {unsuitable
              ? `The ${label} encoder here can't take this video.`
              : `No ${label} encoder works on this computer.`}
          </strong>
          <p className="text-xs text-muted-foreground">
            {unsuitable
              ? `${props.needsChoice} Choose how to split:`
              : `Precise cuts re-encode, and this video is ${label}. Choose how to split:`}
          </p>
          <fieldset className="flex flex-col gap-1 text-[13px]">
            <legend className="sr-only">Split as</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="precise-fallback"
                checked={props.fallback === "webm"}
                onChange={() => props.onFallbackChoice("webm")}
              />
              WebM: VP9 video, Opus audio
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="precise-fallback"
                checked={false}
                onChange={() => props.onFallbackChoice("lossless")}
              />
              Lossless cut on keyframes
            </label>
          </fieldset>
        </div>
      </div>
    );
  } else if (props.fallback === "webm") {
    body = (
      <p className="text-xs text-muted-foreground">
        Re-encodes each part as WebM (VP9 video, Opus audio), {PRECISE_COST} Names end in .webm.
      </p>
    );
  } else if (props.reencode) {
    body = (
      <p className="text-xs text-muted-foreground">
        Re-encodes each part with the {encoderName(props.reencode)}, {PRECISE_COST}
      </p>
    );
  } else {
    body = <p className="text-xs text-muted-foreground">Re-encodes each part, {PRECISE_COST}</p>;
  }

  return (
    <section aria-labelledby="cut-title" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 id="cut-title" className="text-base font-semibold">
          Cut
        </h2>
        <div
          role="radiogroup"
          aria-label="Cut"
          className="inline-flex rounded-md border border-border bg-muted p-0.5"
        >
          {MODES.map(({ mode, label: text }, i) => {
            const checked = props.cutMode === mode;
            return (
              <button
                key={mode}
                ref={(el) => {
                  buttons.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                onClick={() => choose(mode, false)}
                onKeyDown={(e) => {
                  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
                  e.preventDefault();
                  choose(MODES[(i + 1) % MODES.length].mode, true);
                }}
                className={cn(
                  "rounded-sm px-3 py-1 text-[13px] font-medium",
                  checked ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                )}
              >
                {text}
              </button>
            );
          })}
        </div>
      </div>
      {body}
    </section>
  );
}
