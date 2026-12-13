// The only module that talks to wavesurfer.js. The waveform is drawn from peaks computed in Rust
// and the audio streams from the asset protocol, so the webview never decodes the whole file.
// Component tests replace this module with a test double.
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { type Region } from "wavesurfer.js/plugins/regions";
import { styleNonce } from "@/lib/style-nonce";

export interface WaveformMarker {
  id: string;
  secs: number;
  suggested: boolean;
  /** Text on the marker's handle: the number of the segment it starts, or "Suggested". */
  label: string;
}

export interface WaveformCallbacks {
  onTime(secs: number): void;
  onPlayingChange(playing: boolean): void;
  onMarkerMoved(id: string, secs: number): void;
  onMarkerSelected(id: string): void;
  onError(message: string): void;
}

export interface WaveformHandle {
  setMarkers(markers: WaveformMarker[], selectedId: string | null): void;
  highlight(range: { start: number; end: number } | null): void;
  playPause(): void;
  playRange(start: number, end: number): void;
  seek(secs: number): void;
  zoom(pxPerSec: number): void;
  currentTime(): number;
  destroy(): void;
}

export interface WaveformSource {
  url: string;
  peaks: number[];
  duration: number;
}

const HIGHLIGHT_ID = "segment-highlight";

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function themeColors() {
  return {
    waveColor: cssVar("--wave"),
    progressColor: cssVar("--wave-progress"),
    cursorColor: cssVar("--playhead"),
  };
}

/** A marker's handle. wavesurfer draws inside a shadow root, which page CSS does not reach, so
 *  the handle is styled inline from the design tokens (custom properties do cross the boundary).
 *  Placed markers have a filled, numbered handle; suggested ones a dashed, hollow one. */
function handle(marker: WaveformMarker, selected: boolean): HTMLElement {
  const el = document.createElement("span");
  el.textContent = marker.label;
  const color = marker.suggested ? "var(--marker-suggested)" : "var(--marker)";
  Object.assign(el.style, {
    position: "absolute",
    bottom: "2px",
    left: "0",
    transform: "translateX(-50%)",
    minWidth: "22px",
    padding: "0 5px",
    borderRadius: "4px",
    font: "600 12px/18px var(--font-sans)",
    textAlign: "center",
    pointerEvents: "none",
    background: marker.suggested ? "var(--card)" : color,
    color: marker.suggested ? color : "var(--card)",
    border: marker.suggested ? `2px dashed ${color}` : `2px solid ${color}`,
    outline: selected ? "2px solid var(--ring)" : "none",
    outlineOffset: "2px",
  });
  return el;
}

export function createWaveform(
  container: HTMLElement,
  source: WaveformSource,
  callbacks: WaveformCallbacks,
): WaveformHandle {
  const regions = RegionsPlugin.create();
  const ws = WaveSurfer.create({
    container,
    url: source.url,
    peaks: [source.peaks],
    duration: source.duration,
    height: "auto",
    normalize: true,
    barWidth: 2,
    barGap: 1,
    cursorWidth: 2,
    dragToSeek: false,
    autoScroll: true,
    plugins: [regions],
    // wavesurfer's shadow-root stylesheet needs the page's style nonce under the release CSP.
    cspNonce: styleNonce(),
    ...themeColors(),
  });

  ws.on("timeupdate", (t) => callbacks.onTime(t));
  ws.on("interaction", (t) => callbacks.onTime(t));
  ws.on("play", () => callbacks.onPlayingChange(true));
  ws.on("pause", () => callbacks.onPlayingChange(false));
  ws.on("finish", () => callbacks.onPlayingChange(false));
  ws.on("error", (e) => callbacks.onError(e.message));
  regions.on("region-updated", (region: Region) => {
    if (region.id !== HIGHLIGHT_ID) callbacks.onMarkerMoved(region.id, region.start);
  });
  regions.on("region-clicked", (region: Region, e: MouseEvent) => {
    if (region.id === HIGHLIGHT_ID) return;
    e.stopPropagation();
    callbacks.onMarkerSelected(region.id);
  });

  // Follow the system theme while the waveform is open.
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  const onScheme = () => ws.setOptions(themeColors());
  scheme.addEventListener("change", onScheme);

  let highlight: Region | null = null;

  // wavesurfer throws on zoom until its audio data exists, so a zoom asked for earlier waits for
  // the decode event.
  let decoded = false;
  let pendingZoom: number | null = null;
  ws.on("decode", () => {
    decoded = true;
    if (pendingZoom !== null) ws.zoom(pendingZoom);
    pendingZoom = null;
  });

  return {
    setMarkers(markers, selectedId) {
      for (const region of regions.getRegions()) {
        if (region.id !== HIGHLIGHT_ID) region.remove();
      }
      for (const marker of markers) {
        regions.addRegion({
          id: marker.id,
          start: marker.secs,
          drag: true,
          resize: false,
          color: cssVar(marker.suggested ? "--marker-suggested" : "--marker"),
          content: handle(marker, marker.id === selectedId),
        });
      }
    },
    highlight(range) {
      highlight?.remove();
      highlight = range
        ? regions.addRegion({
            id: HIGHLIGHT_ID,
            start: range.start,
            end: range.end,
            drag: false,
            resize: false,
            color: cssVar("--segment-highlight"),
          })
        : null;
    },
    playPause: () => void ws.playPause(),
    playRange: (start, end) => void ws.play(start, end),
    seek: (secs) => ws.setTime(secs),
    zoom(pxPerSec) {
      if (decoded) ws.zoom(pxPerSec);
      else pendingZoom = pxPerSec;
    },
    currentTime: () => ws.getCurrentTime(),
    destroy() {
      scheme.removeEventListener("change", onScheme);
      ws.destroy();
    },
  };
}

/** Largest zoom that keeps the waveform's width within what browsers can draw. */
export function maxZoom(durationSecs: number): number {
  return Math.max(1, Math.min(1_000, Math.floor(8_000_000 / Math.max(durationSecs, 1))));
}

/** How many peaks to request: dense enough to zoom in, bounded for multi-hour files. */
export function peakCountFor(durationSecs: number): number {
  return Math.round(Math.min(20_000, Math.max(2_000, durationSecs * 100)));
}
