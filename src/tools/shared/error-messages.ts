import type { AppError, ErrorCode } from "@/lib/ipc";

export interface ErrorMessage {
  title: string;
  description: string;
}

const MESSAGES: Record<ErrorCode, ErrorMessage> = {
  fileNotFound: {
    title: "File not found",
    description: "The file was moved or deleted. Choose it again.",
  },
  notMp3: {
    title: "Not an MP3 file",
    description: "This file does not contain MP3 audio. Choose a different file.",
  },
  notMedia: {
    title: "Not a media file",
    description: "This file cannot be read as video or audio. Choose a different file.",
  },
  engineUnavailable: {
    title: "Media engine unavailable",
    description:
      "The FFmpeg component bundled with Desktop Toolkits could not be started. Reinstall the app.",
  },
  engineDependencyMissing: {
    title: "Video engine unavailable",
    description:
      "A system library the media engine needs is missing. Install it with your package manager, then restart Desktop Toolkits.",
  },
  engineFailed: {
    title: "The split failed",
    description: "The media engine reported an error. The files written so far are listed.",
  },
  encoderUnavailable: {
    title: "No suitable encoder",
    description: "No encoder on this computer can write this. Choose WebM or a lossless cut.",
  },
  frameTableNotReady: {
    title: "The video is not ready",
    description: "The video's frames have not been read yet, or the file changed. Open it again.",
  },
  folderNotWritable: {
    title: "Folder is not writable",
    description: "Choose a folder you can save files in.",
  },
  wouldOverwriteSource: {
    title: "This would overwrite the source file",
    description:
      "An output has the same name as the file being split. Change the file name template or the folder.",
  },
  nameConflict: {
    title: "A file with this name appeared",
    description:
      "A file was created at one of the output names during the split and was left unchanged.",
  },
  diskFull: {
    title: "The disk is full",
    description: "Free up space or choose another folder. The files written so far are listed.",
  },
  invalidTemplate: {
    title: "Invalid file name template",
    description: "Fix the template to continue.",
  },
  invalidMarkers: {
    title: "Markers need attention",
    description: "Check the markers and try again.",
  },
  invalidSettings: {
    title: "Settings need attention",
    description: "Check the values and try again.",
  },
  invalidArgument: {
    title: "Something went wrong",
    description: "The request could not be processed.",
  },
  timedOut: {
    title: "Reading the file took too long",
    description:
      "The file may be on a slow or disconnected drive. Copy it to this computer, then open it again.",
  },
  cancelled: { title: "Cancelled", description: "The operation was cancelled." },
  internal: {
    title: "Something went wrong",
    description: "A file could not be read or written.",
  },
};

/** Title and next step for an error. Validation errors, a missing system library and an
 *  unavailable encoder carry their own specific description. `overrides` replaces the wording
 *  for some codes, in a tool's own words. */
export function messageFor(
  error: AppError,
  overrides: Partial<Record<ErrorCode, ErrorMessage>> = {},
): ErrorMessage {
  const base = overrides[error.code] ?? MESSAGES[error.code] ?? MESSAGES.internal;
  const specific =
    error.code === "invalidTemplate" ||
    error.code === "invalidMarkers" ||
    error.code === "invalidSettings" ||
    error.code === "engineDependencyMissing" ||
    error.code === "encoderUnavailable";
  return specific ? { title: base.title, description: error.message } : base;
}
