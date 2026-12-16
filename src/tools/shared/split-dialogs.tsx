// Dialogs for decisions that block progress: replacing markers or the open file, replacing
// existing files, the running split, and its outcome.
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
import { baseName } from "@/lib/format";
import type { AppError, SplitProgress, SplitResult } from "@/lib/ipc";
import { messageFor, type ErrorMessage } from "./error-messages";
import type { Confirm } from "./split-types";

function FileList({ paths }: { paths: string[] }) {
  return (
    <ul className="tabular max-h-32 overflow-auto rounded-md border border-border bg-card px-2.5 py-2">
      {paths.map((p) => (
        <li key={p}>{baseName(p)}</li>
      ))}
    </ul>
  );
}

export function ConfirmDialog({
  confirm,
  fileName,
  onConfirm,
  onCancel,
}: {
  confirm: Confirm | null;
  fileName: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!confirm) return null;
  const replaceFile = confirm.kind === "replace-file";
  const count = replaceFile ? 0 : confirm.count;
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {replaceFile
              ? "Open another file?"
              : `Replace ${count} ${count === 1 ? "marker" : "markers"}?`}
          </DialogTitle>
          <DialogDescription>
            {replaceFile
              ? `The markers on ${fileName} will be discarded.`
              : confirm.source === "silence"
                ? "Detecting silence will replace the current markers with suggestions."
                : "Generating markers will replace the current markers."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {replaceFile ? "Keep current file" : "Keep markers"}
          </Button>
          <Button onClick={onConfirm}>{replaceFile ? "Open file" : "Replace markers"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConflictDialog({
  names,
  folder,
  onReplace,
  onBack,
  single = false,
}: {
  names: string[];
  folder: string;
  onReplace: () => void;
  onBack: () => void;
  /** For a tool that writes one file: the question names that file. */
  single?: boolean;
}) {
  const n = names.length;
  const named = single && n === 1;
  return (
    <Dialog open onOpenChange={(open) => !open && onBack()}>
      <DialogContent role="alertdialog" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {named
              ? `Replace ${names[0]}?`
              : `Replace ${n} existing ${n === 1 ? "file" : "files"}?`}
          </DialogTitle>
          <DialogDescription>
            {named
              ? "A file with this name already exists"
              : n === 1
                ? "This file already exists"
                : "These files already exist"}{" "}
            in {folder} and will be replaced.
          </DialogDescription>
        </DialogHeader>
        {!named && <FileList paths={names} />}
        <DialogFooter>
          <Button variant="outline" onClick={onBack}>
            Go back
          </Button>
          <Button variant="destructive" onClick={onReplace}>
            {named ? "Replace file" : `Replace ${n} ${n === 1 ? "file" : "files"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function describeSegment(progress: SplitProgress): string {
  return progress.stage === "cutting"
    ? `Cutting segment ${progress.segmentIndex} of ${progress.segmentCount}`
    : `Writing file ${progress.segmentIndex} of ${progress.segmentCount}: ${progress.fileName}`;
}

export function ProgressDialog({
  sourceName,
  progress,
  cancelling,
  onCancel,
  describe = describeSegment,
}: {
  sourceName: string;
  progress: SplitProgress | null;
  cancelling: boolean;
  onCancel: () => void;
  /** What is being written, in the tool's words. */
  describe?: (progress: SplitProgress) => string;
}) {
  const percent = Math.round((progress?.overallFraction ?? 0) * 100);
  const status = progress ? describe(progress) : "Starting…";
  return (
    <Dialog open onOpenChange={(open) => !open && !cancelling && onCancel()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Splitting {sourceName}</DialogTitle>
          <DialogDescription role="status" className="tabular">
            {cancelling ? "Cancelling…" : status}
          </DialogDescription>
        </DialogHeader>
        <Progress value={percent} aria-label="Split progress" />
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

export function ResultDialog({
  result,
  onOpenFolder,
  onClose,
  messages = messageFor,
}: {
  result: SplitResult;
  onOpenFolder: () => void;
  onClose: () => void;
  /** Title and next step for a failure, in the tool's words. */
  messages?: (error: AppError) => ErrorMessage;
}) {
  const n = result.written.length;
  const files = `${n} ${n === 1 ? "file" : "files"}`;
  let title: string;
  let description: string;
  let icon = null;
  if (result.status === "completed") {
    title = `${files} written`;
    description = "The split finished.";
    icon = <CircleCheck aria-hidden="true" className="size-5 text-success" />;
  } else if (result.status === "cancelled") {
    title = "Split cancelled";
    description = `${n === 1 ? "1 file was" : `${n} files were`} written. No partial file was left.`;
  } else {
    const message = result.error
      ? messages(result.error)
      : { title: "The split failed", description: "" };
    title = message.title;
    description = `${message.description} ${n === 1 ? "1 file was" : `${n} files were`} written. No partial file was left.`;
    icon = <CircleX aria-hidden="true" className="size-5 text-destructive" />;
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {icon}
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {n > 0 && <FileList paths={result.written} />}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {n > 0 && (
            <Button
              variant={result.status === "completed" ? "default" : "outline"}
              onClick={onOpenFolder}
            >
              Open folder
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
