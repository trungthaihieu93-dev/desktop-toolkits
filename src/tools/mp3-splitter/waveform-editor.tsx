import { Loader2, Maximize2, Minus, Pause, Play, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { formatClock } from "@/lib/format";
import { audioUrl, type AudioInfo, type Peaks } from "@/lib/ipc";
import type { Marker } from "./splitter-reducer";
import { secsAt } from "./splitter-reducer";
import { createWaveform, type WaveformHandle } from "../shared/waveform-adapter";

interface WaveformEditorProps {
  info: AudioInfo;
  peaks: Peaks | null;
  peaksError: string | null;
  markers: Marker[];
  markersRevision: number;
  selectedMarkerId: string | null;
  highlight: { start: number; end: number } | null;
  playhead: number;
  playing: boolean;
  zoom: number;
  handleRef: React.MutableRefObject<WaveformHandle | null>;
  onTime: (secs: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onMarkerMoved: (id: string, secs: number) => void;
  onMarkerSelected: (id: string) => void;
  onAddMarker: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
}

/** Labels for marker handles: the number of the segment each marker starts. */
function labels(markers: Marker[]): Map<string, string> {
  return new Map(markers.map((m, i) => [m.id, m.suggested ? "Suggested" : String(i + 2)]));
}

export function WaveformEditor(props: WaveformEditorProps) {
  const { info, peaks, handleRef } = props;
  const container = useRef<HTMLDivElement>(null);
  // The latest callbacks for the waveform's events, updated after each commit.
  const callbacks = useRef(props);
  useLayoutEffect(() => {
    callbacks.current = props;
  });

  // Create the waveform once the peaks are ready; recreate it for a new file.
  useEffect(() => {
    if (!container.current || !peaks) return;
    const handle = createWaveform(
      container.current,
      { url: audioUrl(info.path), peaks: peaks.peaks, duration: info.durationSecs },
      {
        onTime: (t) => callbacks.current.onTime(t),
        onPlayingChange: (p) => callbacks.current.onPlayingChange(p),
        onMarkerMoved: (id, secs) => callbacks.current.onMarkerMoved(id, secs),
        onMarkerSelected: (id) => callbacks.current.onMarkerSelected(id),
        onError: () => {},
      },
    );
    handleRef.current = handle;
    return () => {
      handle.destroy();
      handleRef.current = null;
    };
  }, [info.path, info.durationSecs, peaks, handleRef]);

  // Redraw markers whenever they change, including a refused move that must snap back.
  const { markers, markersRevision, selectedMarkerId } = props;
  useEffect(() => {
    const names = labels(markers);
    handleRef.current?.setMarkers(
      markers.map((m) => ({
        id: m.id,
        secs: secsAt(info, m.frame),
        suggested: m.suggested,
        label: names.get(m.id) ?? "",
      })),
      selectedMarkerId,
    );
  }, [markers, markersRevision, selectedMarkerId, info, peaks, handleRef]);

  useEffect(() => {
    handleRef.current?.highlight(props.highlight);
  }, [props.highlight, peaks, handleRef]);

  useEffect(() => {
    handleRef.current?.zoom(props.zoom);
  }, [props.zoom, peaks, handleRef]);

  return (
    <section
      aria-label="Waveform editor"
      className="flex flex-col rounded-lg border border-border bg-card"
    >
      <div className="relative mx-3 mt-3 h-[clamp(120px,22vh,220px)] bg-wave-canvas">
        <div
          ref={container}
          role="img"
          aria-label={`Waveform of ${info.path.split(/[\\/]/).pop()}`}
          className="h-full"
        />
        {!peaks && !props.peaksError && (
          <div
            role="status"
            className="absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground"
          >
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            Building waveform…
          </div>
        )}
        {props.peaksError && (
          <p
            role="status"
            className="absolute inset-0 flex items-center justify-center text-muted-foreground"
          >
            The waveform could not be drawn. You can still place markers and split.
          </p>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2 border-t border-border px-3 py-2">
        <Button
          size="icon"
          aria-label={props.playing ? "Pause" : "Play"}
          aria-pressed={props.playing}
          title={`${props.playing ? "Pause" : "Play"} (Space)`}
          disabled={!peaks}
          onClick={() => handleRef.current?.playPause()}
        >
          {props.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Button>
        <span
          role="status"
          aria-label={`Position ${formatClock(props.playhead)} of ${formatClock(info.durationSecs)}`}
          className="tabular text-[13px]"
        >
          {formatClock(props.playhead)} / {formatClock(info.durationSecs)}
        </span>
        <Button variant="outline" title="Add marker at playhead (M)" onClick={props.onAddMarker}>
          <Plus aria-hidden="true" />
          Marker
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Zoom out"
          title="Zoom out (Ctrl+−)"
          onClick={props.onZoomOut}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Zoom in"
          title="Zoom in (Ctrl+=)"
          onClick={props.onZoomIn}
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          aria-label="Fit whole file"
          title="Fit whole file (Ctrl+0)"
          onClick={props.onZoomFit}
        >
          <Maximize2 aria-hidden="true" />
          Fit
        </Button>
      </div>
    </section>
  );
}
