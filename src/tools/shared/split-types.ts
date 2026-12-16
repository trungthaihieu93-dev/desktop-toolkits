// Types shared by the splitters' reducers and the panels they drive.

/** How markers are placed. */
export type Mode = "manual" | "silence" | "interval";

export interface IntervalSettings {
  kind: "every" | "parts";
  minutes: number;
  seconds: number;
  parts: number;
}

/** A question that must be answered before markers or the open file are replaced. */
export type Confirm =
  | { kind: "replace-markers"; source: "silence" | "interval"; count: number }
  | { kind: "replace-file"; path: string };
