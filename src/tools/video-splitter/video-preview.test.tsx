import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type ComponentProps } from "react";
import { StillRequester, type StillSource, VideoPreview } from "./video-preview";

function bitmap() {
  return { width: 640, height: 360, close: vi.fn() } as unknown as ImageBitmap;
}

function stillSource() {
  const pending = new Map<string, { resolve: () => void; reject: () => void }>();
  let next = 0;
  const source: StillSource & { pending: typeof pending; cancelled: string[] } = {
    pending,
    cancelled: [],
    newJobId: () => `still-${++next}`,
    fetch: (jobId) =>
      new Promise<Blob>((resolve, reject) =>
        pending.set(jobId, {
          resolve: () => resolve(new Blob()),
          reject: () => reject(new Error()),
        }),
      ),
    cancel: (jobId) => source.cancelled.push(jobId),
    decode: () => Promise.resolve(bitmap()),
  };
  return source;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("still requester", () => {
  it("cancels the previous still when a new one is asked for", () => {
    const source = stillSource();
    const requester = new StillRequester(source, vi.fn());
    requester.request(1, 640, false);
    requester.request(2, 640, true);
    expect(source.cancelled).toEqual(["still-1"]);
    requester.dispose();
    expect(source.cancelled).toEqual(["still-1", "still-2"]);
  });

  it("drops a still that arrives after a newer request", async () => {
    const source = stillSource();
    const onFrame = vi.fn();
    const requester = new StillRequester(source, onFrame);
    requester.request(1, 640, false);
    requester.request(2, 640, true);
    source.pending.get("still-1")?.resolve();
    await flush();
    expect(onFrame).not.toHaveBeenCalled();
    source.pending.get("still-2")?.resolve();
    await flush();
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(onFrame.mock.calls[0][1]).toBe(true);
  });

  it("keeps the last picture when a still fails", async () => {
    const source = stillSource();
    const onFrame = vi.fn();
    const requester = new StillRequester(source, onFrame);
    requester.request(1, 640, true);
    source.pending.get("still-1")?.reject();
    await flush();
    expect(onFrame).not.toHaveBeenCalled();
  });
});

type Props = ComponentProps<typeof VideoPreview>;

function renderPreview(extra: Partial<Props> = {}) {
  const props: Props = {
    src: "asset://localhost/talk.mkv",
    audioSrc: null,
    videoRef: createRef<HTMLVideoElement>(),
    audioRef: createRef<HTMLAudioElement>(),
    preview: { kind: "playable", request: 1, firstFrame: 0 },
    copy: { kind: "none" },
    stillSecs: null,
    dragging: false,
    timeLabel: "0:12:03.400",
    stills: stillSource(),
    onCreateCopy: vi.fn(),
    onCancelCopy: vi.fn(),
    onAudioError: vi.fn(),
    onPlayingChange: vi.fn(),
    onTime: vi.fn(),
    ...extra,
  };
  render(<VideoPreview {...props} />);
  return props;
}

describe("video preview", () => {
  it("names the picture after the playhead's time", () => {
    renderPreview();
    expect(screen.getByRole("img", { name: "Video preview at 0:12:03.400" })).toBeInTheDocument();
  });

  it("shows that playback is being checked", () => {
    renderPreview({ preview: { kind: "checking", request: 1 } });
    expect(screen.getByRole("status")).toHaveTextContent("Loading preview…");
  });

  it("offers a preview copy in fallback, and plays the audio alone where it can", async () => {
    const user = userEvent.setup();
    const props = renderPreview({
      preview: { kind: "fallback", request: 1, audio: true },
      audioSrc: "asset://localhost/talk.mkv",
    });
    expect(screen.getByRole("img", { name: "Still frame at 0:12:03.400" })).toBeInTheDocument();
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("asset://localhost/talk.mkv");
    await user.click(screen.getByRole("button", { name: "Create 360p preview copy" }));
    expect(props.onCreateCopy).toHaveBeenCalled();
  });

  it("reports an audio-only clock that cannot play", () => {
    const props = renderPreview({
      preview: { kind: "fallback", request: 1, audio: true },
      audioSrc: "asset://localhost/talk.mkv",
    });
    document.querySelector("audio")?.dispatchEvent(new Event("error"));
    expect(props.onAudioError).toHaveBeenCalled();
  });

  it("shows the copy's progress with a cancel action", async () => {
    const user = userEvent.setup();
    const props = renderPreview({
      preview: { kind: "fallback", request: 1, audio: false },
      copy: { kind: "creating", jobId: "preview-1", fraction: 0.42 },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Creating a 360p preview copy… 42%");
    expect(screen.getByRole("progressbar", { name: "Preview copy progress" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancelCopy).toHaveBeenCalled();
  });

  it("says when the copy plays, and why a copy failed", () => {
    renderPreview({ copy: { kind: "ready", id: "c", path: "p" } });
    expect(screen.getByText("Preview copy, 360p")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Playing a 360p preview copy. Parts are cut from the original file.",
    );
  });

  it("explains a failed copy and lets the user try again", () => {
    renderPreview({
      preview: { kind: "fallback", request: 1, audio: false },
      copy: { kind: "failed", error: { code: "diskFull", message: "No space left", detail: null } },
    });
    expect(
      screen.getByText("The preview copy could not be made: No space left"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create 360p preview copy" })).toBeInTheDocument();
  });
});
