import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/format";

export interface SegmentRow {
  index: number;
  startSecs: number;
  endSecs: number;
  fileName: string | null;
  suggested: boolean;
}

interface SegmentListProps {
  rows: SegmentRow[];
  selected: number | null;
  onSelect: (index: number) => void;
  onPlay: (index: number) => void;
}

export function SegmentList({ rows, selected, onSelect, onPlay }: SegmentListProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="min-h-0 flex-1 overflow-auto" tabIndex={-1}>
        <table aria-label="Segments" className="tabular w-full border-collapse">
          <thead>
            <tr className="text-left text-xs font-medium text-muted-foreground">
              <th className="border-b border-border px-2 py-1.5">#</th>
              <th className="border-b border-border px-2 py-1.5">Start</th>
              <th className="border-b border-border px-2 py-1.5">End</th>
              <th className="border-b border-border px-2 py-1.5 text-right">Length</th>
              <th className="border-b border-border px-2 py-1.5">File</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.index}
                tabIndex={0}
                aria-selected={selected === row.index}
                aria-label={`Segment ${row.index}, ${formatClock(row.startSecs)} to ${formatClock(row.endSecs)}`}
                onClick={() => onSelect(row.index)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onSelect(row.index);
                    onPlay(row.index);
                  }
                }}
                className={cn(
                  "h-7 cursor-default border-b border-border",
                  selected === row.index && "bg-accent text-accent-foreground",
                )}
              >
                <td className="px-2">{row.index}</td>
                <td className="px-2">{formatClock(row.startSecs)}</td>
                <td className="px-2">{formatClock(row.endSecs)}</td>
                <td className="px-2 text-right">{formatClock(row.endSecs - row.startSecs)}</td>
                <td className="px-2">
                  <span className="truncate">{row.fileName ?? "…"}</span>
                  {row.suggested && (
                    <span className="ml-2 rounded-full border border-dashed border-marker-suggested px-1.5 text-xs text-marker-suggested">
                      Suggested
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="note" className="flex gap-2 text-xs text-muted-foreground">
        <Info aria-hidden="true" className="mt-px size-3.5 shrink-0 text-warning" />
        Cuts land on MP3 frames, about 26 ms apart, so nothing is re-encoded. A segment may begin
        with a faint click.
      </p>
    </div>
  );
}
