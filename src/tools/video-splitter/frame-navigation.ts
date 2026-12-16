// Frame and keyframe steps, and the video splitter's keyboard map (.design/screens/video-splitter.md,
// "Keyboard"). Pure functions, so the rules are testable without rendering.
import type { FrameTable } from "@/lib/ipc";
import { frameCount, nextKeyframe, previousKeyframe } from "./media-time";

export type Step = "previousFrame" | "nextFrame" | "previousKeyframe" | "nextKeyframe";

/** The frame `step` leads to from `frame`, staying inside the video. */
export function stepFrom(table: FrameTable, frame: number, step: Step): number {
  const last = frameCount(table) - 1;
  switch (step) {
    case "previousFrame":
      return Math.max(0, frame - 1);
    case "nextFrame":
      return Math.min(last, frame + 1);
    case "previousKeyframe":
      return previousKeyframe(table, frame) ?? 0;
    case "nextKeyframe":
      return nextKeyframe(table, frame) ?? frame;
  }
}

/** Where a marker moves to: by one frame, or to the previous or next keyframe. Markers stay
 *  strictly inside the video. */
export function markerStep(table: FrameTable, frame: number, step: Step): number {
  const last = frameCount(table) - 1;
  return Math.min(last, Math.max(1, stepFrom(table, frame, step)));
}

export type Shortcut =
  | { kind: "open" }
  | { kind: "zoomIn" }
  | { kind: "zoomOut" }
  | { kind: "zoomFit" }
  | { kind: "escape" }
  | { kind: "playPause" }
  | { kind: "addMarker" }
  | { kind: "deleteMarker" }
  | { kind: "step"; step: Step }
  /** Move the selected marker; arrows on a part row. */
  | { kind: "nudgeMarker"; step: Step };

interface KeyEventLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
}

/** Where focus is, as far as shortcuts care. */
type Focus = "field" | "own-arrows" | "row" | "button" | "other";

function focusOf(target: EventTarget | null): Focus {
  if (!(target instanceof HTMLElement)) return "other";
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return "field";
  const role = target.getAttribute("role");
  // Tabs, radio groups and marker handles keep their own arrow keys.
  if (role === "tab" || role === "radio" || role === "option" || target.dataset.markerHandle) {
    return "own-arrows";
  }
  if (target.tagName === "TR" || role === "row") return "row";
  if (target.tagName === "BUTTON" || target.tagName === "A" || role === "button") return "button";
  return "other";
}

function arrowStep(key: string, shift: boolean): Step | null {
  if (key === "ArrowLeft") return shift ? "previousKeyframe" : "previousFrame";
  if (key === "ArrowRight") return shift ? "nextKeyframe" : "nextFrame";
  return null;
}

/** The shortcut a key press means, or null when the focused control keeps the key. Shortcuts never
 *  fire in text or number fields. */
export function shortcutFor(event: KeyEventLike): Shortcut | null {
  const focus = focusOf(event.target);
  if (focus === "field") return null;
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key;
  if (mod && !event.altKey) {
    if (key.toLowerCase() === "o") return { kind: "open" };
    if (key === "=" || key === "+") return { kind: "zoomIn" };
    if (key === "-") return { kind: "zoomOut" };
    if (key === "0") return { kind: "zoomFit" };
    return null;
  }
  if (event.altKey || mod) return null;
  if (key === "Escape") return { kind: "escape" };
  const step = arrowStep(key, event.shiftKey);
  if (step) {
    if (focus === "own-arrows") return null;
    return focus === "row" ? { kind: "nudgeMarker", step } : { kind: "step", step };
  }
  if (key === " ")
    return focus === "button" || focus === "own-arrows" ? null : { kind: "playPause" };
  if (key === "m" || key === "M") return { kind: "addMarker" };
  if (key === "Delete" || key === "Backspace") return { kind: "deleteMarker" };
  return null;
}
