import { EyeOff, Image as ImageIcon, Info, Loader2, Volume2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { CopyState, Preview } from "./video-splitter-reducer";

/** Where still frames come from: one cancellable job per picture. */
export interface StillSource {
  newJobId(): string;
  /** A JPEG of the frame at `secs` (cut time), `width` pixels wide; the keyframe at or before it
   *  unless `exact`. */
  fetch(jobId: string, secs: number, width: number, exact: boolean): Promise<Blob>;
  cancel(jobId: string): void;
  decode(jpeg: Blob): Promise<ImageBitmap>;
}

/** Asks for one still at a time. A new request cancels the one before it, and a picture that
 *  arrives after a newer request was made is dropped, so a late answer never replaces a newer one. */
export class StillRequester {
  private sequence = 0;
  private jobId: string | null = null;

  constructor(
    private readonly source: StillSource,
    private readonly onFrame: (bitmap: ImageBitmap, exact: boolean) => void,
  ) {}

  request(secs: number, width: number, exact: boolean) {
    const sequence = ++this.sequence;
    if (this.jobId) this.source.cancel(this.jobId);
    const jobId = this.source.newJobId();
    this.jobId = jobId;
    this.source
      .fetch(jobId, secs, width, exact)
      .then((jpeg) => this.source.decode(jpeg))
      .then(
        (bitmap) => {
          if (sequence !== this.sequence) return bitmap.close();
          this.jobId = null;
          this.onFrame(bitmap, exact);
        },
        () => {
          // A cancelled or failed still leaves the last picture in place.
          if (sequence === this.sequence) this.jobId = null;
        },
      );
  }

  dispose() {
    this.sequence++;
    if (this.jobId) this.source.cancel(this.jobId);
    this.jobId = null;
  }
}

const STILL_WIDTH = { min: 16, max: 1920, fallback: 640 };

interface VideoPreviewProps {
  /** What the video element plays: the original or its preview copy. */
  src: string;
  /** The audio-only clock's source, when the video cannot play but its audio can. */
  audioSrc: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preview: Preview;
  copy: CopyState;
  /** The frame at the playhead, on the cut timeline; drives still frames in fallback. */
  stillSecs: number | null;
  /** The playhead is being dragged: still frames show the nearest keyframe. */
  dragging: boolean;
  /** The playhead's time, as shown on screen. */
  timeLabel: string;
  stills: StillSource;
  onCreateCopy: () => void;
  onCancelCopy: () => void;
  onAudioError: () => void;
  /** The video element's own playback, for when no waveform drives it yet. */
  onPlayingChange: (playing: boolean) => void;
  onTime: (mediaSecs: number) => void;
}

export function VideoPreview({ videoRef, audioRef, ...props }: VideoPreviewProps) {
  const { preview, copy } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [still, setStill] = useState<{ exact: boolean } | null>(null);
  const fallback = preview.kind === "fallback";
  const checking = preview.kind === "checking" || preview.kind === "measuring";
  const playingCopy = copy.kind === "ready" && preview.kind === "playable";

  // The latest still source, for the requester created once.
  const stills = useRef(props.stills);
  useLayoutEffect(() => {
    stills.current = props.stills;
  });
  const requester = useRef<StillRequester | null>(null);
  useEffect(() => {
    const r = new StillRequester(
      {
        newJobId: () => stills.current.newJobId(),
        fetch: (...args) => stills.current.fetch(...args),
        cancel: (jobId) => stills.current.cancel(jobId),
        decode: (jpeg) => stills.current.decode(jpeg),
      },
      (bitmap, exact) => {
        const el = canvas.current;
        const ctx = el?.getContext("2d");
        if (el && ctx) {
          el.width = bitmap.width;
          el.height = bitmap.height;
          ctx.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
        setStill({ exact });
      },
    );
    requester.current = r;
    return () => {
      r.dispose();
      requester.current = null;
    };
  }, []);

  // In fallback, follow the playhead: the nearest keyframe while dragging, the exact frame after.
  const { stillSecs, dragging } = props;
  useEffect(() => {
    if (!fallback || stillSecs === null) return;
    const ratio = window.devicePixelRatio || 1;
    const box = canvas.current?.parentElement?.clientWidth ?? 0;
    const shown = Math.round(box * ratio) || STILL_WIDTH.fallback;
    const width = Math.min(STILL_WIDTH.max, Math.max(STILL_WIDTH.min, shown));
    requester.current?.request(stillSecs, width, !dragging);
  }, [fallback, stillSecs, dragging]);

  const label = fallback
    ? `Still frame at ${props.timeLabel}`
    : checking
      ? "Loading preview"
      : playingCopy
        ? `Video preview from the preview copy at ${props.timeLabel}`
        : `Video preview at ${props.timeLabel}`;

  const chip =
    fallback && still
      ? dragging || !still.exact
        ? "Nearest keyframe while dragging"
        : `Frame at ${props.timeLabel}`
      : playingCopy
        ? "Preview copy, 360p"
        : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card">
      <div
        role="img"
        aria-label={label}
        className="relative flex min-h-0 flex-1 items-center justify-center bg-(--video-canvas) text-(--video-canvas-foreground)"
      >
        <video
          ref={videoRef}
          src={props.src}
          preload="auto"
          playsInline
          onPlay={() => props.onPlayingChange(true)}
          onPause={() => props.onPlayingChange(false)}
          onTimeUpdate={(e) => props.onTime(e.currentTarget.currentTime)}
          className={cn("size-full object-contain", (fallback || checking) && "invisible")}
        />
        {fallback && <canvas ref={canvas} className="absolute max-h-full max-w-full" />}
        {props.audioSrc && (
          <audio
            ref={audioRef}
            src={props.audioSrc}
            preload="auto"
            className="hidden"
            onError={props.onAudioError}
          />
        )}
        {checking && (
          <span role="status" className="absolute flex items-center gap-2 text-[13px]">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            Loading preview…
          </span>
        )}
        {chip && (
          <span className="tabular absolute top-2 left-2 flex items-center gap-1.5 rounded-sm bg-(--video-canvas) px-1.5 py-0.5 text-xs">
            {fallback && <ImageIcon aria-hidden="true" className="size-3.5" />}
            {chip}
          </span>
        )}
      </div>
      <PreviewNote
        preview={preview}
        copy={copy}
        onCreateCopy={props.onCreateCopy}
        onCancelCopy={props.onCancelCopy}
      />
    </div>
  );
}

function PreviewNote({
  preview,
  copy,
  onCreateCopy,
  onCancelCopy,
}: {
  preview: Preview;
  copy: CopyState;
  onCreateCopy: () => void;
  onCancelCopy: () => void;
}) {
  const bar = "flex items-center gap-2.5 border-t border-border px-3 py-2 text-[13px]";
  if (copy.kind === "creating") {
    const percent = Math.round(copy.fraction * 100);
    return (
      <div className={bar}>
        <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin text-primary" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span role="status" className="tabular">
            Creating a 360p preview copy… {percent}%
          </span>
          <Progress value={percent} aria-label="Preview copy progress" />
        </div>
        <Button variant="outline" onClick={onCancelCopy}>
          Cancel
        </Button>
      </div>
    );
  }
  if (copy.kind === "ready" && preview.kind === "playable") {
    return (
      <div role="status" className={bar}>
        <Info aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-muted-foreground">
          Playing a 360p preview copy. Parts are cut from the original file. The copy is deleted
          when you close the file.
        </span>
      </div>
    );
  }
  if (preview.kind !== "fallback") return null;
  const failed = copy.kind === "failed" ? copy.error.message : null;
  return (
    <div className={bar}>
      {preview.audio ? (
        <Volume2 aria-hidden="true" className="size-4 shrink-0" />
      ) : (
        <EyeOff aria-hidden="true" className="size-4 shrink-0" />
      )}
      <div role="status" className="min-w-0 flex-1">
        {preview.audio ? (
          <>
            <strong>Audio only.</strong> This video can't be previewed here. Still frames follow the
            playhead.
          </>
        ) : (
          <>
            <strong>No preview.</strong> Neither the video nor its audio can be played here. Still
            frames follow the playhead.
          </>
        )}
        {failed && (
          <span className="block text-xs text-destructive">
            The preview copy could not be made: {failed}
          </span>
        )}
      </div>
      {copy.kind !== "ready" && (
        <Button variant="outline" onClick={onCreateCopy}>
          Create 360p preview copy
        </Button>
      )}
    </div>
  );
}
