import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { CodecPicker } from "./codec-picker";

type Props = ComponentProps<typeof CodecPicker>;

const mf = { kind: "mediaFoundation", hardware: true } as const;

function setup(extra: Partial<Props> = {}) {
  const props: Props = {
    format: "mp4",
    encoders: {
      kind: "checked",
      support: {
        h264: {
          state: "available",
          encoder: { codec: "h264", ffmpegName: "h264_mf", framework: mf },
        },
        hevc: { state: "unavailable", reason: "This computer has no working HEVC encoder" },
      },
    },
    fits: { h264: { kind: "fits" } },
    codec: "h264",
    onCodecChange: vi.fn(),
    onCheckAgain: vi.fn(),
    onUseWebm: vi.fn(),
    audio: "aac",
    onAudioChange: vi.fn(),
    ...extra,
  };
  const user = userEvent.setup();
  render(<CodecPicker {...props} />);
  return { props, user };
}

const codecGroup = () => screen.getByRole("radiogroup", { name: "Video codec" });

describe("CodecPicker", () => {
  it("shows every encoder, the unavailable one disabled with its reason as its description", () => {
    setup();
    const h264 = screen.getByRole("radio", { name: "H.264" });
    expect(h264).toHaveAttribute("aria-checked", "true");
    expect(h264).toHaveTextContent("Media Foundation");
    const hevc = screen.getByRole("radio", { name: "HEVC" });
    expect(hevc).toHaveAttribute("aria-disabled", "true");
    expect(hevc).toHaveTextContent("Unavailable");
    expect(hevc).toHaveAccessibleDescription("This computer has no working HEVC encoder.");
    expect(screen.getByText("AAC (the only audio codec in MP4)")).toBeInTheDocument();
  });

  it("says encoders are being checked and keeps those rows waiting", () => {
    setup({ encoders: { kind: "checking" }, fits: {}, codec: null });
    expect(screen.getByRole("status")).toHaveTextContent("Checking encoders…");
    expect(codecGroup()).toHaveAttribute("aria-busy", "true");
    for (const name of ["H.264", "HEVC"]) {
      const radio = screen.getByRole("radio", { name });
      expect(radio).toHaveAttribute("aria-disabled", "true");
      expect(radio).toHaveTextContent("Checking…");
    }
  });

  it("points to WebM when no MP4 encoder works", async () => {
    const { props, user } = setup({
      encoders: {
        kind: "checked",
        support: {
          h264: { state: "unavailable", reason: "No H.264 encoder on this computer" },
          hevc: { state: "unavailable", reason: "No HEVC encoder on this computer" },
        },
      },
      fits: {},
      codec: null,
    });
    expect(screen.getByRole("radio", { name: "H.264" })).toHaveAccessibleDescription(
      "No H.264 encoder on this computer.",
    );
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(
      "No MP4 encoder works on this computer. WebM works everywhere and plays in browsers and most players.",
    );
    await user.click(within(note).getByRole("button", { name: "Use WebM" }));
    expect(props.onUseWebm).toHaveBeenCalledOnce();
  });

  it("offers to check again after an inconclusive check", async () => {
    const { props, user } = setup({
      encoders: {
        kind: "checked",
        support: {
          h264: { state: "unknown", reason: "The H.264 encoder is busy" },
          hevc: { state: "unavailable", reason: "No HEVC encoder" },
        },
      },
      fits: {},
      codec: null,
    });
    const reason = "The check was inconclusive: the H.264 encoder is busy.";
    const h264 = screen.getByRole("radio", { name: "H.264" });
    expect(h264).toHaveTextContent("Not checked");
    expect(h264).toHaveAccessibleDescription(reason);
    const again = screen.getByRole("button", { name: "Check again" });
    expect(again).toHaveAccessibleDescription(reason);
    await user.click(again);
    expect(props.onCheckAgain).toHaveBeenCalledOnce();
  });

  it("names the source property when an encoder does not suit the file", () => {
    setup({
      format: "mkv",
      fits: {
        h264: {
          kind: "unsuitable",
          reason: "This video is 10-bit; the Media Foundation path encodes 8-bit only",
        },
      },
      codec: "vp9",
      audio: "opus",
    });
    const h264 = screen.getByRole("radio", { name: "H.264" });
    expect(h264).toHaveTextContent("Doesn't suit this file");
    expect(h264).toHaveAccessibleDescription(
      "This video is 10-bit; the Media Foundation path encodes 8-bit only.",
    );
    expect(screen.getByRole("radio", { name: "AV1" })).toHaveAccessibleDescription(
      "Smaller files; slower to encode.",
    );
  });

  it("moves onto an unavailable codec with the arrows but never chooses it", async () => {
    const { props, user } = setup({ format: "mkv", codec: "h264" });
    screen.getByRole("radio", { name: "H.264" }).focus();
    await user.keyboard("{ArrowDown}");
    const hevc = screen.getByRole("radio", { name: "HEVC" });
    expect(hevc).toHaveFocus();
    await user.keyboard(" ");
    expect(props.onCodecChange).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "VP9" })).toHaveFocus();
    expect(props.onCodecChange).toHaveBeenLastCalledWith("vp9");
  });

  it("lets MKV choose AAC or Opus audio", async () => {
    const { props, user } = setup({ format: "mkv" });
    const audio = screen.getByRole("radiogroup", { name: "Audio codec" });
    expect(within(audio).getByRole("radio", { name: "AAC" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(within(audio).getByRole("radio", { name: "Opus" }));
    expect(props.onAudioChange).toHaveBeenCalledWith("opus");
  });

  it("shows no audio codec for a file without audio", () => {
    setup({ format: "webm", codec: "vp9", audio: null });
    expect(screen.queryByText(/Audio codec/)).not.toBeInTheDocument();
  });
});
