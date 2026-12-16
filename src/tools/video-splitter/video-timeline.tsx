import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatMillis } from "@/lib/format";
import type { FrameTable, Peaks } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import {
  createWaveform,
  type MediaWaveformHandle,
  type WaveformView,
} from "../shared/waveform-adapter";
import type { Step } from "./frame-navigation";
import { endSecs, frameCount, peaksOnMediaTimeline, toCutTime, toMediaTime } from "./media-time";
import {
  BitmapCache,
  cssVar,
  drawKeyframes,
  drawLines,
  drawRuler,
  drawThumbnails,
  KEYFRAME_LANE_HEIGHT,
  keyframeLane,
  keyframeTimes,
  type Line,
  prepareCanvas,
  RULER_HEIGHT,
  rulerTicks,
  THUMBNAIL,
  ThumbnailLoader,
  thumbnailSlots,
  type ThumbnailSource,
  timeAt,
  xAt,
} from "./timeline-overlays";
import type { Marker } from "./video-splitter-reducer";

/** Thumbnails kept decoded per file. */
const THUMBNAIL_CACHE_SIZE = 400;
const UPPER_LANES = RULER_HEIGHT + KEYFRAME_LANE_HEIGHT + THUMBNAIL.height;

/** Where a marker's part really starts, for the ghost line and the shift chip (lossless). */
export interface Ghost {
  markerId: string;
  /** Cut seconds of the keyframe the part starts on. */
  startSecs: number;
  shiftSecs: number;
}

interface VideoTimelineProps {
  table: FrameTable | null;
  /** How far the frame table has been read, in seconds, and how long the file is. */
  tableProgress: number;
  durationSecs: number;
  tableError: string | null;
  onCancelTable: () => void;
  hasAudio: boolean;
  peaks: Peaks | null;
  peaksError: string | null;
  /** Media time = cut time + origin. */
  origin: number;
  /** Which element's clock the timeline follows; null until the preview has decided. */
  clock: "video" | "audio" | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  markers: Marker[];
  markersRevision: number;
  selectedMarkerId: string | null;
  ghosts: Ghost[];
  /** The selected part, in cut seconds. */
  highlight: { start: number; end: number } | null;
  /** The playhead, in media seconds, and the frame it shows. */
  playhead: number;
  frame: number;
  playing: boolean;
  canPlay: boolean;
  zoom: number;
  handleRef: React.MutableRefObject<MediaWaveformHandle | null>;
  thumbnails: ThumbnailSource;
  onTime: (mediaSecs: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onDrag: (dragging: boolean) => void;
  onSeek: (mediaSecs: number) => void;
  onSeekFrame: (frame: number) => void;
  onStep: (step: Step) => void;
  onPlayPause: () => void;
  onAddMarker: () => void;
  onMarkerMoved: (id: string, cutSecs: number) => void;
  onMarkerSelected: (id: string) => void;
  onMarkerStep: (id: string, step: Step) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
}

const time = (secs: number) => formatMillis(secs);

export function VideoTimeline(props: VideoTimelineProps) {
  const { table, handleRef, origin, clock } = props;
  const ready = table !== null;
  const timeLabel = time(ready ? table.times[props.frame] : 0);
  const durationLabel = time(props.durationSecs);

  return (
    <section
      aria-label="Timeline"
      className="flex flex-col rounded-lg border border-border bg-card"
    >
      <div className="flex items-center gap-1 border-b border-border px-3 py-1.5">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous keyframe"
          title="Previous keyframe (Shift+←)"
          disabled={!ready}
          onClick={() => props.onStep("previousKeyframe")}
        >
          <SkipBack aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous frame"
          title="Previous frame (←)"
          disabled={!ready}
          onClick={() => props.onStep("previousFrame")}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          size="icon"
          aria-label={props.playing ? "Pause" : "Play"}
          aria-pressed={props.playing}
          title={`${props.playing ? "Pause" : "Play"} (Space)`}
          disabled={!props.canPlay}
          onClick={props.onPlayPause}
        >
          {props.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next frame"
          title="Next frame (→)"
          disabled={!ready}
          onClick={() => props.onStep("nextFrame")}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next keyframe"
          title="Next keyframe (Shift+→)"
          disabled={!ready}
          onClick={() => props.onStep("nextKeyframe")}
        >
          <SkipForward aria-hidden="true" />
        </Button>
        <span
          role="status"
          aria-label={`Position ${timeLabel} of ${durationLabel}`}
          className="tabular mx-2 text-[13px]"
        >
          {timeLabel} / {durationLabel}
        </span>
        <Button
          variant="outline"
          title="Add marker at playhead (M)"
          disabled={!ready}
          onClick={props.onAddMarker}
        >
          <Plus aria-hidden="true" />
          Marker
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Zoom out"
          title="Zoom out (Ctrl+−)"
          disabled={!ready}
          onClick={props.onZoomOut}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Zoom in"
          title="Zoom in (Ctrl+=)"
          disabled={!ready}
          onClick={props.onZoomIn}
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          aria-label="Fit whole file"
          title="Fit whole file (Ctrl+0)"
          disabled={!ready}
          onClick={props.onZoomFit}
        >
          <Maximize2 aria-hidden="true" />
          Fit
        </Button>
      </div>
      {table ? (
        <Lanes {...props} table={table} origin={origin} clock={clock} handleRef={handleRef} />
      ) : (
        <TableLoading
          progress={props.durationSecs > 0 ? props.tableProgress / props.durationSecs : 0}
          error={props.tableError}
          onCancel={props.onCancelTable}
        />
      )}
    </section>
  );
}

function TableLoading({
  progress,
  error,
  onCancel,
}: {
  progress: number;
  error: string | null;
  onCancel: () => void;
}) {
  if (error) {
    return (
      <p role="alert" className="px-3 py-3 text-[13px] text-destructive">
        The timeline could not be built: {error}
      </p>
    );
  }
  const percent = Math.min(100, Math.round(progress * 100));
  return (
    <div className="flex flex-col gap-2 px-3 py-3">
      <div className="flex items-center justify-between gap-3">
        <span role="status" className="tabular text-[13px]">
          Building the timeline… {percent}%
        </span>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <Progress value={percent} aria-label="Timeline progress" />
      <p className="text-xs text-muted-foreground">
        You can play the video meanwhile. Markers and frame steps become available when the timeline
        is ready.
      </p>
    </div>
  );
}

type LanesProps = VideoTimelineProps & { table: FrameTable };

function Lanes(props: LanesProps) {
  const { table, origin, clock, handleRef, peaks, hasAudio } = props;
  const container = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const keyframes = useRef<HTMLCanvasElement>(null);
  const thumbs = useRef<HTMLCanvasElement>(null);
  const lines = useRef<HTMLCanvasElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<WaveformView | null>(null);
  // Markers, highlight and zoom are applied again once a new waveform has drawn.
  const drawn = view !== null;

  // The latest props for the waveform's events and the loaders, updated after each commit.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const mediaDuration = toMediaTime(endSecs(table), origin);
  const waveformReady =
    clock !== null && (!hasAudio || peaks !== null || props.peaksError !== null);
  const peakLine = useMemo(
    () => peaksOnMediaTimeline(hasAudio ? peaks : null, mediaDuration, origin),
    [hasAudio, peaks, mediaDuration, origin],
  );

  // Create the waveform once the clock and the peaks are ready; recreate it for a new file or a
  // new origin. The clock moving to another element does not recreate it.
  const clockElement = useRef(() => {
    const { clock: kind, audioRef, videoRef } = latest.current;
    return kind === "audio" ? audioRef.current : kind === "video" ? videoRef.current : null;
  });
  useEffect(() => {
    const media = clockElement.current();
    if (!container.current || !waveformReady || !media) return;
    const handle = createWaveform(
      container.current,
      { media, peaks: peakLine, duration: mediaDuration },
      {
        onTime: (t) => latest.current.onTime(t),
        onPlayingChange: (p) => latest.current.onPlayingChange(p),
        onMarkerMoved: (id, secs) => latest.current.onMarkerMoved(id, toCutTime(secs, origin)),
        onMarkerSelected: (id) => latest.current.onMarkerSelected(id),
        onError: () => {},
        onView: setView,
        onDrag: (dragging) => latest.current.onDrag(dragging),
      },
      { dragToSeek: true },
    );
    handleRef.current = handle;
    return () => {
      handle.destroy();
      handleRef.current = null;
      setView(null);
    };
  }, [waveformReady, peakLine, mediaDuration, origin, handleRef]);

  useEffect(() => {
    const media = clockElement.current();
    if (media) handleRef.current?.setMedia(media);
  }, [clock, handleRef]);

  // Markers on the waveform: lines only; the numbered handles are drawn below the lanes.
  const { markers, markersRevision, selectedMarkerId } = props;
  useEffect(() => {
    handleRef.current?.setMarkers(
      markers.map((m) => ({
        id: m.id,
        secs: toMediaTime(table.times[m.frame], origin),
        suggested: m.suggested,
        label: "",
      })),
      selectedMarkerId,
    );
  }, [markers, markersRevision, selectedMarkerId, table, origin, drawn, handleRef]);

  const highlight = props.highlight;
  useEffect(() => {
    handleRef.current?.highlight(
      highlight
        ? { start: toMediaTime(highlight.start, origin), end: toMediaTime(highlight.end, origin) }
        : null,
    );
  }, [highlight, origin, drawn, handleRef]);

  useEffect(() => {
    handleRef.current?.zoom(props.zoom);
  }, [props.zoom, drawn, handleRef]);

  // ----- overlays ------------------------------------------------------------------------

  const keyTimes = useMemo(() => keyframeTimes(table), [table]);

  useEffect(() => {
    if (!view) return;
    const rulerCtx = ruler.current && prepareCanvas(ruler.current, view.width, RULER_HEIGHT);
    if (rulerCtx) {
      drawRuler(
        rulerCtx,
        rulerTicks(view, origin),
        view.width,
        (s) => formatMillis(s, { hours: false }).replace(/\.000$/, ""),
        cssVar("--muted-foreground"),
      );
    }
    const keyCtx =
      keyframes.current && prepareCanvas(keyframes.current, view.width, KEYFRAME_LANE_HEIGHT);
    if (keyCtx) {
      drawKeyframes(keyCtx, keyframeLane(keyTimes, view, origin), view.width, cssVar("--keyframe"));
    }
  }, [view, keyTimes, origin]);

  // Thumbnails for the span in view, fetched lazily and kept per file.
  const cache = useRef<BitmapCache | null>(null);
  const slots = useMemo(
    () => (view ? thumbnailSlots(table, view, origin) : []),
    [table, view, origin],
  );
  const drawStrip = useRef(() => {});
  useLayoutEffect(() => {
    drawStrip.current = () => {
      if (!view || !thumbs.current) return;
      const ctx = prepareCanvas(thumbs.current, view.width, THUMBNAIL.height);
      if (ctx && cache.current) {
        drawThumbnails(ctx, slots, cache.current, view.width, {
          placeholder: cssVar("--muted"),
          canvas: cssVar("--video-canvas"),
        });
      }
    };
  });
  const loader = useRef<ThumbnailLoader | null>(null);
  useEffect(() => {
    const bitmaps = new BitmapCache(THUMBNAIL_CACHE_SIZE);
    cache.current = bitmaps;
    const l = new ThumbnailLoader(
      {
        newJobId: () => latest.current.thumbnails.newJobId(),
        fetch: (jobId, keyframe) => latest.current.thumbnails.fetch(jobId, keyframe),
        cancel: (jobId) => latest.current.thumbnails.cancel(jobId),
        decode: (jpeg) => latest.current.thumbnails.decode(jpeg),
      },
      bitmaps,
      () => drawStrip.current(),
    );
    loader.current = l;
    return () => {
      l.dispose();
      bitmaps.clear();
      loader.current = null;
      cache.current = null;
    };
  }, [table]);
  useEffect(() => {
    drawStrip.current();
    loader.current?.want(slots.map((s) => s.keyframe));
  }, [slots]);

  // Lines across every lane: ghosts where lossless cuts land, markers and the playhead above
  // the waveform (which draws its own).
  const ghostLines: Line[] = useMemo(
    () => props.ghosts.map((g) => ({ secs: toMediaTime(g.startSecs, origin), kind: "ghost" })),
    [props.ghosts, origin],
  );
  useEffect(() => {
    if (!view || !lines.current) return;
    const height = lines.current.parentElement?.clientHeight || UPPER_LANES;
    const ctx = prepareCanvas(lines.current, view.width, height);
    if (!ctx) return;
    const upper: Line[] = [
      ...markers.map((m): Line => ({
        secs: toMediaTime(table.times[m.frame], origin),
        kind: m.suggested ? "suggested" : "marker",
      })),
      { secs: props.playhead, kind: "playhead" },
    ];
    // Ghosts cross every lane; markers and the playhead only the lanes above the waveform.
    const colors = lineColors();
    drawLines(
      ctx,
      view,
      height,
      ghostLines,
      highlight
        ? { start: toMediaTime(highlight.start, origin), end: toMediaTime(highlight.end, origin) }
        : null,
      colors,
    );
    drawLines(ctx, view, UPPER_LANES, upper, null, colors, { clear: false });
  }, [view, markers, ghostLines, highlight, props.playhead, table, origin]);

  // ----- input ---------------------------------------------------------------------------

  function seekAt(clientX: number) {
    if (!view || !lanes.current) return;
    const x = clientX - lanes.current.getBoundingClientRect().left;
    props.onSeek(Math.min(view.end, Math.max(0, timeAt(view, x))));
  }

  const last = frameCount(table) - 1;
  const playheadText = `${time(table.times[props.frame])} of ${time(endSecs(table))}`;

  return (
    <div className="flex flex-col pb-1">
      <div
        ref={lanes}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={props.frame}
        aria-valuetext={playheadText}
        onKeyDown={(e) => {
          if (e.key === "Home" || e.key === "End") {
            e.preventDefault();
            props.onSeekFrame(e.key === "Home" ? 0 : last);
          }
        }}
        className="relative mx-3 mt-2 outline-offset-2"
      >
        <div
          className="relative"
          style={{ height: UPPER_LANES }}
          onPointerDown={(e) => seekAt(e.clientX)}
        >
          <canvas
            ref={ruler}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 w-full"
            style={{ height: RULER_HEIGHT }}
          />
          <canvas
            ref={keyframes}
            aria-hidden="true"
            title="Keyframes"
            className="absolute left-0 w-full"
            style={{ top: RULER_HEIGHT, height: KEYFRAME_LANE_HEIGHT }}
          />
          <canvas
            ref={thumbs}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 w-full"
            style={{ top: RULER_HEIGHT + KEYFRAME_LANE_HEIGHT, height: THUMBNAIL.height }}
          />
        </div>
        <div className="relative h-[clamp(40px,8vh,96px)] bg-wave-canvas">
          <div ref={container} className="h-full" />
          {hasAudio && !peaks && !props.peaksError && (
            <div
              role="status"
              className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-muted-foreground"
            >
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              Building waveform…
            </div>
          )}
          {!hasAudio && (
            <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-xs text-muted-foreground">
              No audio
            </span>
          )}
          {hasAudio && props.peaksError && (
            <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-xs text-muted-foreground">
              The waveform could not be drawn. You can still place markers and split.
            </span>
          )}
        </div>
        <canvas
          ref={lines}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full"
        />
      </div>
      {view && <Handles {...props} view={view} />}
    </div>
  );
}

function lineColors() {
  return {
    marker: cssVar("--marker"),
    suggested: cssVar("--marker-suggested"),
    ghost: cssVar("--snap-ghost"),
    playhead: cssVar("--playhead"),
    halo: cssVar("--wave-canvas"),
    highlight: cssVar("--segment-highlight"),
  };
}

/** Numbered marker handles under the lanes: one tab stop, ← → move the marker by a frame (with
 *  Shift, to a keyframe), ↑ ↓ move between handles. In lossless mode each handle carries a chip
 *  with how much earlier its part starts. */
function Handles(props: LanesProps & { view: WaveformView }) {
  const { view, table, origin, markers, selectedMarkerId } = props;
  const row = useRef<HTMLDivElement>(null);
  // A handle being dragged: where it is drawn, and where the pointer went down.
  const [drag, setDrag] = useState<{ id: string; x: number; startX: number } | null>(null);
  const ghosts = new Map(props.ghosts.map((g) => [g.markerId, g]));
  const tabStop = markers.find((m) => m.id === selectedMarkerId)?.id ?? markers[0]?.id;

  function focusHandle(index: number) {
    row.current?.querySelector<HTMLElement>(`[data-handle-index="${index}"]`)?.focus();
  }

  function secsAt(clientX: number) {
    const left = row.current?.getBoundingClientRect().left ?? 0;
    return toCutTime(Math.max(0, timeAt(view, clientX - left)), origin);
  }

  return (
    <div ref={row} className="relative mx-3 h-8">
      {markers.map((marker, i) => {
        const markerSecs = table.times[marker.frame];
        const x = drag?.id === marker.id ? drag.x : xAt(view, toMediaTime(markerSecs, origin));
        if (x < -20 || x > view.width + 20) return null;
        const ghost = ghosts.get(marker.id);
        const selected = marker.id === selectedMarkerId;
        const shift = ghost && ghost.shiftSecs > 0 ? ghost.shiftSecs.toFixed(2) : null;
        const ghostX = ghost ? xAt(view, toMediaTime(ghost.startSecs, origin)) : x;
        const value = shift
          ? `${time(markerSecs)}; part starts ${shift} s earlier, at the keyframe ${time(ghost?.startSecs ?? markerSecs)}`
          : time(markerSecs);
        return (
          <div key={marker.id}>
            {shift && x - ghostX > 8 && (
              <span
                aria-hidden="true"
                className="absolute top-1 h-2 border-x border-t border-dashed border-(--snap-ghost)"
                style={{ left: ghostX, width: x - ghostX }}
              />
            )}
            {shift && (
              <span
                aria-hidden="true"
                className="tabular absolute top-2.5 -translate-x-full rounded-sm border border-(--snap-ghost) bg-card px-1 text-[11px] whitespace-nowrap"
                style={{ left: x - 14 }}
              >
                {selected ? `starts ${shift} s earlier` : `−${shift} s`}
              </span>
            )}
            <span
              role="slider"
              tabIndex={marker.id === tabStop ? 0 : -1}
              data-marker-handle={marker.id}
              data-handle-index={i}
              aria-label={`Marker ${i + 2}`}
              aria-valuemin={1}
              aria-valuemax={frameCount(table) - 1}
              aria-valuenow={marker.frame}
              aria-valuetext={value}
              onClick={() => props.onMarkerSelected(marker.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  const back = e.key === "ArrowLeft";
                  props.onMarkerStep(
                    marker.id,
                    e.shiftKey
                      ? back
                        ? "previousKeyframe"
                        : "nextKeyframe"
                      : back
                        ? "previousFrame"
                        : "nextFrame",
                  );
                } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  const next = i + (e.key === "ArrowUp" ? -1 : 1);
                  if (next >= 0 && next < markers.length) {
                    props.onMarkerSelected(markers[next].id);
                    focusHandle(next);
                  }
                }
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                props.onMarkerSelected(marker.id);
                setDrag({ id: marker.id, x, startX: e.clientX });
              }}
              onPointerMove={(e) => {
                if (drag?.id !== marker.id) return;
                const left = row.current?.getBoundingClientRect().left ?? 0;
                setDrag({ ...drag, x: e.clientX - left });
              }}
              onPointerUp={(e) => {
                if (drag?.id !== marker.id) return;
                setDrag(null);
                // A click selects the marker; only a drag moves it.
                if (Math.abs(e.clientX - drag.startX) > 2) {
                  props.onMarkerMoved(marker.id, secsAt(e.clientX));
                }
              }}
              className={cn(
                "absolute top-1 min-w-[22px] -translate-x-1/2 cursor-ew-resize rounded-sm border-2 px-1 text-center text-xs leading-[18px] font-semibold",
                marker.suggested
                  ? "border-dashed border-marker-suggested bg-card text-marker-suggested"
                  : "border-marker bg-marker text-card",
                selected && "outline-2 outline-offset-2 outline-ring",
              )}
              style={{ left: x }}
            >
              {marker.suggested ? "Suggested" : i + 2}
            </span>
          </div>
        );
      })}
    </div>
  );
}
