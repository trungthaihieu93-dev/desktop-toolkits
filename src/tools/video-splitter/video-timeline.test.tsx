import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type ComponentProps } from "react";
import type { FrameTable } from "@/lib/ipc";
import type { MediaWaveformHandle, WaveformCallbacks } from "../shared/waveform-adapter";
import { VideoTimeline } from "./video-timeline";

const waveform = vi.hoisted(() => ({ callbacks: null as WaveformCallbacks | null }));

vi.mock("../shared/waveform-adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/waveform-adapter")>();
  return {
    ...actual,
    createWaveform: vi.fn((_c: HTMLElement, _s: unknown, callbacks: WaveformCallbacks) => {
      waveform.callbacks = callbacks;
      return {
        setMarkers: vi.fn(),
        highlight: vi.fn(),
        playPause: vi.fn(),
        playRange: vi.fn(),
        seek: vi.fn(),
        zoom: vi.fn(),
        currentTime: () => 0,
        setMedia: vi.fn(),
        destroy: vi.fn(),
      };
    }),
  };
});

beforeEach(() => {
  waveform.callbacks = null;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => vi.restoreAllMocks());

const table: FrameTable = {
  times: Float64Array.from({ length: 1_000 }, (_, i) => i / 25),
  keyframes: Uint32Array.from({ length: 20 }, (_, i) => i * 50),
};

type Props = ComponentProps<typeof VideoTimeline>;

function renderTimeline(extra: Partial<Props> = {}) {
  const video = document.createElement("video");
  const props: Props = {
    table,
    tableProgress: 0,
    durationSecs: 40,
    tableError: null,
    onCancelTable: vi.fn(),
    hasAudio: false,
    peaks: null,
    peaksError: null,
    origin: 0,
    clock: "video",
    videoRef: { current: video },
    audioRef: createRef<HTMLAudioElement>(),
    markers: [
      { id: "m1", frame: 82, suggested: false },
      { id: "m2", frame: 300, suggested: false },
    ],
    markersRevision: 1,
    selectedMarkerId: "m1",
    ghosts: [
      { markerId: "m1", startSecs: 2, shiftSecs: 1.28 },
      { markerId: "m2", startSecs: 12, shiftSecs: 0 },
    ],
    highlight: null,
    playhead: 0,
    frame: 0,
    playing: false,
    canPlay: true,
    zoom: 0,
    handleRef: { current: null as MediaWaveformHandle | null },
    thumbnails: {
      newJobId: () => "still-1",
      fetch: () => new Promise(() => {}),
      cancel: vi.fn(),
      decode: vi.fn(),
    },
    onTime: vi.fn(),
    onPlayingChange: vi.fn(),
    onDrag: vi.fn(),
    onSeek: vi.fn(),
    onSeekFrame: vi.fn(),
    onStep: vi.fn(),
    onPlayPause: vi.fn(),
    onAddMarker: vi.fn(),
    onMarkerMoved: vi.fn(),
    onMarkerSelected: vi.fn(),
    onMarkerStep: vi.fn(),
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onZoomFit: vi.fn(),
    ...extra,
  };
  const view = render(<VideoTimeline {...props} />);
  if (props.table) act(() => waveform.callbacks?.onView?.({ start: 0, end: 40, width: 800 }));
  return { props, view };
}

describe("video timeline", () => {
  it("shows the timeline being built, with cancel", async () => {
    const user = userEvent.setup();
    const { props } = renderTimeline({ table: null, tableProgress: 10 });
    expect(screen.getByText("Building the timeline… 25%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next frame" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancelTable).toHaveBeenCalled();
  });

  it("says when the timeline could not be built", () => {
    renderTimeline({ table: null, tableError: "The engine stopped." });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The timeline could not be built: The engine stopped.",
    );
  });

  it("steps with the transport buttons", async () => {
    const user = userEvent.setup();
    const { props } = renderTimeline();
    await user.click(screen.getByRole("button", { name: "Previous keyframe" }));
    await user.click(screen.getByRole("button", { name: "Next frame" }));
    expect(vi.mocked(props.onStep).mock.calls).toEqual([["previousKeyframe"], ["nextFrame"]]);
  });

  it("jumps to the first and last frame with Home and End on the playhead", async () => {
    const user = userEvent.setup();
    const { props } = renderTimeline();
    screen.getByRole("slider", { name: "Playhead" }).focus();
    await user.keyboard("{End}{Home}");
    expect(vi.mocked(props.onSeekFrame).mock.calls).toEqual([[999], [0]]);
  });

  it("numbers marker handles, with one tab stop and the shift read aloud", () => {
    renderTimeline();
    const first = screen.getByRole("slider", { name: "Marker 2" });
    const second = screen.getByRole("slider", { name: "Marker 3" });
    expect(first).toHaveAttribute("tabindex", "0");
    expect(second).toHaveAttribute("tabindex", "-1");
    expect(first).toHaveAttribute(
      "aria-valuetext",
      "0:00:03.280; part starts 1.28 s earlier, at the keyframe 0:00:02.000",
    );
    expect(second).toHaveAttribute("aria-valuetext", "0:00:12.000");
    expect(screen.getByText("starts 1.28 s earlier")).toHaveAttribute("aria-hidden", "true");
  });

  it("moves a marker with the arrows on its handle and moves between handles", async () => {
    const user = userEvent.setup();
    const { props } = renderTimeline();
    screen.getByRole("slider", { name: "Marker 2" }).focus();
    await user.keyboard("{ArrowLeft}{Shift>}{ArrowRight}{/Shift}");
    expect(vi.mocked(props.onMarkerStep).mock.calls).toEqual([
      ["m1", "previousFrame"],
      ["m1", "nextKeyframe"],
    ]);
    await user.keyboard("{ArrowDown}");
    expect(props.onMarkerSelected).toHaveBeenLastCalledWith("m2");
    expect(document.activeElement).toBe(screen.getByRole("slider", { name: "Marker 3" }));
  });

  it("drags a marker handle to a new time", () => {
    const { props } = renderTimeline();
    const handle = screen.getByRole("slider", { name: "Marker 3" });
    fireEvent.pointerDown(handle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 400, pointerId: 1 });
    // 400 of 800 px across 40 s.
    expect(props.onMarkerMoved).toHaveBeenCalledWith("m2", 20);
  });

  it("selects a marker on click without moving it", () => {
    const { props } = renderTimeline();
    const handle = screen.getByRole("slider", { name: "Marker 3" });
    fireEvent.pointerDown(handle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 241, pointerId: 1 });
    expect(props.onMarkerSelected).toHaveBeenCalledWith("m2");
    expect(props.onMarkerMoved).not.toHaveBeenCalled();
  });

  it("labels the flat waveform of a video without audio", () => {
    renderTimeline();
    expect(screen.getByText("No audio")).toBeInTheDocument();
  });
});
