// The codec choice for a video format: every encoder stays listed, and one that cannot be used
// here keeps its place with the reason, which assistive technology reads as its description.
import { Loader2, TriangleAlert } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import type { AudioCodec, VideoCodec, VideoFormat } from "@/lib/ipc";
import {
  AUDIO_CODEC_LABELS,
  audioCodecs,
  codecState,
  mp4Works,
  VIDEO_CODEC_LABELS,
  videoCodecs,
  type CodecState,
  type EncoderCheck,
  type Fit,
  type OsCodec,
} from "./format-options";
import { OptionGroup, type Option } from "./option-group";

const AV1_CAPTION = "Smaller files; slower to encode.";

interface CodecPickerProps {
  format: VideoFormat;
  encoders: EncoderCheck;
  fits: Partial<Record<OsCodec, Fit>>;
  codec: VideoCodec | null;
  onCodecChange: (codec: VideoCodec) => void;
  onCheckAgain: () => void;
  onUseWebm: () => void;
  /** The audio codec in effect; null when the file has no audio. */
  audio: AudioCodec | null;
  onAudioChange: (codec: AudioCodec) => void;
}

function codecOption(
  codec: VideoCodec,
  state: CodecState,
  reasonId: string,
  onCheckAgain: () => void,
): Option<VideoCodec> {
  const base = { value: codec, key: codec, title: VIDEO_CODEC_LABELS[codec] };
  switch (state.kind) {
    case "available":
      return {
        ...base,
        end: state.encoder,
        description: codec === "av1" ? AV1_CAPTION : undefined,
      };
    case "checking":
      return { ...base, end: "Checking…", status: "checking" };
    case "unavailable":
      return { ...base, end: "Unavailable", description: state.reason, status: "unavailable" };
    case "unsuitable":
      return {
        ...base,
        end: "Doesn't suit this file",
        description: state.reason,
        status: "unavailable",
      };
    case "inconclusive":
      return {
        ...base,
        end: "Not checked",
        description: state.reason,
        descriptionId: reasonId,
        status: "inconclusive",
        after: (
          <Button
            variant="outline"
            className="h-auto"
            aria-describedby={reasonId}
            onClick={onCheckAgain}
          >
            Check again
          </Button>
        ),
      };
  }
}

export function CodecPicker(props: CodecPickerProps) {
  const id = useId();
  const codecs = videoCodecs(props.format);
  const states = codecs.map((c) => codecState(c, props.encoders, props.fits));
  const checking = states.some((s) => s.kind === "checking");
  const options = codecs.map((codec, i) =>
    codecOption(codec, states[i], `${id}-${codec}-reason`, props.onCheckAgain),
  );
  const noMp4 = props.format === "mp4" && mp4Works(props.encoders, props.fits) === false;
  const audioChoices = audioCodecs(props.format);

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[13px] font-medium">Video codec</h3>
          {checking && (
            <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              Checking encoders…
            </span>
          )}
        </div>
        <OptionGroup
          label="Video codec"
          options={options}
          value={props.codec}
          onChange={props.onCodecChange}
          busy={checking}
        />
        {noMp4 && (
          <div
            role="note"
            className="flex gap-2 rounded-md border border-border px-2.5 py-2 text-xs"
          >
            <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0 text-warning" />
            <div className="flex flex-1 flex-col items-start gap-1.5">
              <p>
                No MP4 encoder works on this computer. WebM works everywhere and plays in browsers
                and most players.
              </p>
              <Button variant="outline" size="sm" onClick={props.onUseWebm}>
                Use WebM
              </Button>
            </div>
          </div>
        )}
      </div>

      {props.audio !== null && (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-[13px] font-medium">Audio codec</h3>
          {audioChoices.length === 1 ? (
            <p className="text-[13px]">
              {AUDIO_CODEC_LABELS[audioChoices[0]]} (the only audio codec in{" "}
              {props.format === "mp4" ? "MP4" : "WebM"})
            </p>
          ) : (
            <OptionGroup
              label="Audio codec"
              options={audioChoices.map((codec) => ({
                value: codec,
                key: codec,
                title: AUDIO_CODEC_LABELS[codec] ?? codec,
              }))}
              value={props.audio}
              onChange={props.onAudioChange}
            />
          )}
        </div>
      )}
    </>
  );
}
