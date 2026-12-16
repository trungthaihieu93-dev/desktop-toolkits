// The running conversion and its outcome (.design/screens/media-converter.md, "States").
import { CircleCheck, CircleX } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { baseName, formatMillis, formatSize } from "@/lib/format";
import type { AppError, ConversionPlan, ConversionResult } from "@/lib/ipc";
import { messageFor } from "../shared/error-messages";
import {
  formatTitle,
  frameworkLabel,
  outputHeightLabel,
  qualityLabel,
  sentence,
  VIDEO_CODEC_LABELS,
} from "./format-options";

/** What is being written, for the progress dialog: "clip.mp4 · H.264 · 1080p · Balanced". */
export function writingLine(plan: ConversionPlan, sourceHeight: number | null): string {
  const target = plan.target;
  const parts = [plan.fileName];
  switch (target.kind) {
    case "remux":
      parts.push("Remux, lossless");
      break;
    case "video":
      parts.push(
        VIDEO_CODEC_LABELS[target.codec],
        outputHeightLabel(target.resolution, sourceHeight ?? 0),
        qualityLabel(target.quality),
      );
      break;
    case "audio":
      parts.push(formatTitle(target));
      if (target.format !== "wav") parts.push(qualityLabel(target.quality));
      break;
  }
  return parts.join(" · ");
}

export function ProgressDialog({
  sourceName,
  line,
  fraction,
  cancelling,
  onCancel,
}: {
  sourceName: string;
  line: string;
  fraction: number;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    // Escape is the same as Cancel.
    <Dialog open onOpenChange={(open) => !open && !cancelling && onCancel()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Converting {sourceName}</DialogTitle>
          <DialogDescription role="status" aria-live="polite" className="tabular">
            {cancelling ? "Cancelling…" : `Writing ${line}`}
          </DialogDescription>
        </DialogHeader>
        <Progress value={percent} aria-label="Conversion progress" />
        <p className="tabular text-xs text-muted-foreground">{percent}%</p>
        <DialogFooter>
          <Button variant="outline" disabled={cancelling} onClick={onCancel}>
            {cancelling ? "Cancelling…" : "Cancel"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface FailureMessage {
  title: string;
  description: string;
  /** Offer "Use WebM": an encoder of this computer is at fault, and WebM's are bundled. */
  useWebm: boolean;
}

/** Title, next step and remedy for a conversion that failed. */
export function failureMessage(
  error: AppError,
  plan: ConversionPlan,
  folder: string,
  sourceName: string,
): FailureMessage {
  const name = plan.fileName;
  const target = plan.target;
  const notWebm = !(target.kind === "video" && target.format === "webm");
  switch (error.code) {
    case "wouldOverwriteSource":
      return {
        title: "This would overwrite the source file",
        description: `The output is ${sourceName} itself, so nothing was written and the source is unchanged. Choose another name or folder.`,
        useWebm: false,
      };
    case "diskFull":
      return {
        title: "The disk is full",
        description: `${name} could not be written to ${folder}, and no partial file was left. Free up space or choose another folder.`,
        useWebm: false,
      };
    case "nameConflict":
      return {
        title: "A file with this name appeared",
        description: `“${name}” was created by something else after you confirmed, so it was not replaced. Nothing was written.`,
        useWebm: false,
      };
    case "folderNotWritable":
      return {
        title: "Folder is not writable",
        description: `Desktop Toolkits can't write to ${folder}. Nothing was written. Choose another folder.`,
        useWebm: false,
      };
    case "fileNotFound":
      return {
        title: "File not found",
        description: `“${sourceName}” was moved or deleted. Nothing was written. Choose the file again.`,
        useWebm: false,
      };
    case "engineFailed": {
      const encoder = plan.videoEncoder;
      if (encoder?.kind === "os") {
        const codec = VIDEO_CODEC_LABELS[encoder.encoder.codec];
        return {
          title: `The ${codec} encoder failed on this file`,
          description: `${frameworkLabel(encoder.encoder.framework)}'s ${codec} encoder stopped with an error partway through. No partial file was left. WebM uses an encoder bundled with the app and works on every computer.`,
          useWebm: true,
        };
      }
      return {
        title: "The conversion failed in the media engine",
        description:
          "The engine stopped with an error. No partial file was left. Try again; if it fails again, the source may be damaged.",
        useWebm: false,
      };
    }
    case "encoderUnavailable":
      return {
        title: "No suitable encoder",
        description: `${sentence(error.message)} Nothing was written.`,
        useWebm: notWebm,
      };
    case "engineUnavailable":
    case "engineDependencyMissing":
      return {
        title: "Video engine unavailable",
        description: `${sentence(error.message)} Nothing was written.`,
        useWebm: false,
      };
    default: {
      const message = messageFor(error);
      return {
        title: message.title,
        description: `${message.description} No partial file was left.`,
        useWebm: false,
      };
    }
  }
}

export function ResultDialog({
  result,
  plan,
  folder,
  sourceName,
  onShowInFolder,
  onUseWebm,
  onClose,
}: {
  result: ConversionResult;
  plan: ConversionPlan;
  folder: string;
  sourceName: string;
  onShowInFolder: () => void;
  onUseWebm: () => void;
  onClose: () => void;
}) {
  if (result.status === "completed") {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CircleCheck aria-hidden="true" className="size-5 text-success" />
              {baseName(result.output ?? plan.fileName)} written
            </DialogTitle>
            <DialogDescription>The conversion finished.</DialogDescription>
          </DialogHeader>
          <dl className="tabular grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted-foreground">Size</dt>
            <dd>{result.sizeBytes !== null ? formatSize(result.sizeBytes) : "Unknown"}</dd>
            <dt className="text-muted-foreground">Duration</dt>
            <dd>{result.durationSecs !== null ? formatMillis(result.durationSecs) : "Unknown"}</dd>
            <dt className="text-muted-foreground">Folder</dt>
            <dd className="break-all">{folder}</dd>
          </dl>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button onClick={onShowInFolder}>Show in folder</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (result.status === "cancelled") {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Conversion cancelled</DialogTitle>
            <DialogDescription>
              No file was written, and no temporary file was left.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const error: AppError = result.error ?? {
    code: "internal",
    message: "The conversion failed.",
    detail: null,
  };
  const message = failureMessage(error, plan, folder, sourceName);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent role="alertdialog" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleX aria-hidden="true" className="size-5 text-destructive" />
            {message.title}
          </DialogTitle>
          <DialogDescription>{message.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant={message.useWebm ? "outline" : "default"} onClick={onClose}>
            Close
          </Button>
          {message.useWebm && <Button onClick={onUseWebm}>Use WebM</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
