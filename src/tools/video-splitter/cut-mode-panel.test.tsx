import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { codecLabel, containerLabel, CutModePanel } from "./cut-mode-panel";

type Props = ComponentProps<typeof CutModePanel>;

function setup(extra: Partial<Props> = {}) {
  const props: Props = {
    cutMode: "lossless",
    onCutModeChange: vi.fn(),
    container: "mkv",
    videoCodec: "h264",
    shifts: [],
    encoders: { kind: "unchecked" },
    waitsForEncoders: true,
    needsChoice: null,
    reencode: null,
    fallback: "ask",
    onFallbackChoice: vi.fn(),
    ...extra,
  };
  render(<CutModePanel {...props} />);
  return props;
}

describe("cut mode panel", () => {
  it("explains a lossless cut, how far cuts move, and that the container is kept", () => {
    setup({ shifts: [0, 1.27, 1.77] });
    expect(screen.getByRole("radio", { name: "Lossless" })).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByText(
        "Copies video and audio without re-encoding. Each part starts on the keyframe at or before its marker, so 2 cuts move earlier, by up to 1.77 s. Parts stay MKV.",
      ),
    ).toBeInTheDocument();
  });

  it("switches mode by click and with the arrow keys", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole("radio", { name: "Precise" }));
    expect(props.onCutModeChange).toHaveBeenLastCalledWith("precise");
    screen.getByRole("radio", { name: "Lossless" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(props.onCutModeChange).toHaveBeenLastCalledWith("precise");
  });

  it("shows the encoder check in progress", () => {
    setup({ cutMode: "precise", encoders: { kind: "checking" } });
    expect(screen.getByRole("status")).toHaveTextContent("Checking encoders…");
  });

  it("names the matching encoder of a precise cut", () => {
    setup({
      cutMode: "precise",
      reencode: {
        video: {
          kind: "os",
          encoder: {
            codec: "h264",
            ffmpegName: "h264_mf",
            framework: { kind: "mediaFoundation", hardware: true },
          },
        },
        audio: "aac",
      },
    });
    expect(
      screen.getByText(
        "Re-encodes each part with the H.264 encoder (h264_mf), so it starts on its marker's frame. Takes longer and slightly reduces quality.",
      ),
    ).toBeInTheDocument();
  });

  it("asks for WebM or a lossless cut when no H.264 encoder works", async () => {
    const user = userEvent.setup();
    const props = setup({
      cutMode: "precise",
      encoders: {
        kind: "checked",
        support: {
          h264: { state: "unavailable", reason: "none" },
          hevc: { state: "unavailable", reason: "none" },
        },
      },
      needsChoice: "No H.264 encoder",
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("No H.264 encoder works on this computer.");
    expect(alert).toHaveTextContent("Precise cuts re-encode, and this video is H.264.");
    const group = screen.getByRole("group", { name: "Split as" });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "WebM: VP9 video, Opus audio" })).not.toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Lossless cut on keyframes" }));
    expect(props.onFallbackChoice).toHaveBeenLastCalledWith("lossless");
    await user.click(screen.getByRole("radio", { name: "WebM: VP9 video, Opus audio" }));
    expect(props.onFallbackChoice).toHaveBeenLastCalledWith("webm");
  });

  it("says why an available encoder cannot take this video", () => {
    setup({
      cutMode: "precise",
      videoCodec: "hevc",
      encoders: {
        kind: "checked",
        support: {
          h264: { state: "unavailable", reason: "none" },
          hevc: {
            state: "available",
            encoder: {
              codec: "hevc",
              ffmpegName: "hevc_mf",
              framework: { kind: "mediaFoundation", hardware: true },
            },
          },
        },
      },
      needsChoice: "It handles 8-bit video only, and this file is 10-bit.",
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The HEVC encoder here can't take this video.It handles 8-bit video only, and this file is 10-bit. Choose how to split:",
    );
  });

  it("says WebM names end in .webm once WebM is chosen", () => {
    setup({ cutMode: "precise", fallback: "webm" });
    expect(
      screen.getByText(/as WebM \(VP9 video, Opus audio\).*Names end in \.webm\./),
    ).toBeInTheDocument();
  });

  it("labels codecs and containers as the design does", () => {
    expect(codecLabel("mpeg2video")).toBe("MPEG-2");
    expect(codecLabel("pcm_s16le")).toBe("PCM");
    expect(codecLabel("theora")).toBe("THEORA");
    expect(containerLabel("webm")).toBe("WebM");
    expect(containerLabel("ts")).toBe("TS");
  });
});
