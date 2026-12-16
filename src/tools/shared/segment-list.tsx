import { Info } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/format";

export interface SegmentRow {
  index: number;
  startSecs: number;
  endSecs: number;
  fileName: string | null;
  suggested: boolean;
  /** How much earlier than its marker the part starts (the Shift column); null for the first. */
  shiftSecs?: number | null;
}

const MP3_NOTE = (
  <p role="note" className="flex gap-2 text-xs text-muted-foreground">
    <Info aria-hidden="true" className="mt-px size-3.5 shrink-0 text-warning" />
    Cuts land on MP3 frames, about 26 ms apart, so nothing is re-encoded. A segment may begin with a
    faint click.
  </p>
);

interface SegmentListProps {
  rows: SegmentRow[];
  selected: number | null;
  onSelect: (index: number) => void;
  onPlay: (index: number) => void;
  /** The table's name, and the word for one of its rows. */
  label?: string;
  unit?: string;
  formatStart?: (secs: number) => string;
  formatLength?: (secs: number) => string;
  /** "files": End and File columns. "shift": Length and Shift, the shift read aloud. */
  columns?: "files" | "shift";
  /** Shown under the table; null for none. */
  note?: ReactNode;
  /** ↑ and ↓ select the previous and next row. */
  arrowSelection?: boolean;
  /** F2 on a row after the first edits its start; called with the typed text on Enter. */
  onStartEdit?: (index: number, text: string) => void;
}

function shiftCell(row: SegmentRow) {
  if (row.shiftSecs === null || row.shiftSecs === undefined) {
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">file start</span>
      </>
    );
  }
  if (row.shiftSecs <= 0) return "0 s";
  const s = row.shiftSecs.toFixed(2);
  return (
    <>
      <span aria-hidden="true">−{s} s</span>
      <span className="sr-only">starts {s} s earlier</span>
    </>
  );
}

export function SegmentList({
  rows,
  selected,
  onSelect,
  onPlay,
  label = "Segments",
  unit = "Segment",
  formatStart = formatClock,
  formatLength = formatClock,
  columns = "files",
  note = MP3_NOTE,
  arrowSelection = false,
  onStartEdit,
}: SegmentListProps) {
  const [editing, setEditing] = useState<number | null>(null);
  const shift = columns === "shift";
  const head = "border-b border-border px-2 py-1.5";

  function focusRow(from: HTMLElement, index: number) {
    const row = from.closest("tbody")?.querySelector<HTMLElement>(`tr[data-index="${index}"]`);
    row?.focus();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="min-h-0 flex-1 overflow-auto" tabIndex={-1}>
        <table aria-label={label} className="tabular w-full border-collapse">
          <thead>
            <tr className="text-left text-xs font-medium text-muted-foreground">
              <th className={head}>#</th>
              <th className={head}>Start</th>
              {shift ? (
                <>
                  <th className={cn(head, "text-right")}>Length</th>
                  <th className={head}>Shift</th>
                </>
              ) : (
                <>
                  <th className={head}>End</th>
                  <th className={cn(head, "text-right")}>Length</th>
                  <th className={head}>File</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.index}
                data-index={row.index}
                tabIndex={0}
                aria-selected={selected === row.index}
                aria-label={`${unit} ${row.index}, ${formatStart(row.startSecs)} to ${formatStart(row.endSecs)}`}
                onClick={() => onSelect(row.index)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onSelect(row.index);
                    onPlay(row.index);
                  } else if (arrowSelection && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    const next = row.index + (e.key === "ArrowUp" ? -1 : 1);
                    if (next < 1 || next > rows.length) return;
                    e.preventDefault();
                    onSelect(next);
                    focusRow(e.currentTarget, next);
                  } else if (e.key === "F2" && onStartEdit && row.index > 1) {
                    e.preventDefault();
                    setEditing(row.index);
                  }
                }}
                className={cn(
                  "h-7 cursor-default border-b border-border",
                  selected === row.index && "bg-accent text-accent-foreground",
                )}
              >
                <td className="px-2">{row.index}</td>
                <td className="px-2">
                  {editing === row.index && onStartEdit ? (
                    <input
                      autoFocus
                      aria-label={`Start of ${unit.toLowerCase()} ${row.index}`}
                      defaultValue={formatStart(row.startSecs)}
                      className="tabular w-32 rounded-sm border border-input bg-card px-1"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          setEditing(null);
                          onStartEdit(row.index, e.currentTarget.value);
                          focusRow(e.currentTarget, row.index);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditing(null);
                          focusRow(e.currentTarget, row.index);
                        }
                      }}
                      onBlur={() => setEditing(null)}
                    />
                  ) : (
                    formatStart(row.startSecs)
                  )}
                </td>
                {shift ? (
                  <>
                    <td className="px-2 text-right">{formatLength(row.endSecs - row.startSecs)}</td>
                    <td className={cn("px-2", !row.shiftSecs && "text-muted-foreground")}>
                      {shiftCell(row)}
                      {row.suggested && (
                        <span className="ml-2 rounded-full border border-dashed border-marker-suggested px-1.5 text-xs text-marker-suggested">
                          Suggested
                        </span>
                      )}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="px-2">{formatStart(row.endSecs)}</td>
                    <td className="px-2 text-right">{formatLength(row.endSecs - row.startSecs)}</td>
                    <td className="px-2">
                      <span className="truncate">{row.fileName ?? "…"}</span>
                      {row.suggested && (
                        <span className="ml-2 rounded-full border border-dashed border-marker-suggested px-1.5 text-xs text-marker-suggested">
                          Suggested
                        </span>
                      )}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note}
    </div>
  );
}
