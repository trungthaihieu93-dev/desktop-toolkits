// A radio group whose unavailable options stay in place, focusable and explained
// (.design/screens/media-converter.md, "Unavailable options"): arrow keys move onto them so the
// reason is read, but never choose them. Radix's RadioGroup skips disabled items, so this is a
// small roving-focus group of its own.
import { Ban, Circle, CircleDot, Loader2, TriangleAlert } from "lucide-react";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** How an option shows: usable, unavailable (ban icon), being checked, or inconclusive. */
export type OptionStatus = "available" | "unavailable" | "checking" | "inconclusive";

export interface Option<T> {
  value: T;
  key: string;
  /** The option's name. */
  title: ReactNode;
  /** Text on the right of a row: the encoder, "Unavailable", "Checking…". */
  end?: ReactNode;
  /** The caption or the reason it cannot be chosen, written under the name. */
  description?: string;
  /** An id for the description, for other elements it describes too. */
  descriptionId?: string;
  /** The id of a description written elsewhere, such as a group's help line. */
  describedBy?: string;
  status?: OptionStatus;
  /** Shown beside the row, such as a "Check again" button. */
  after?: ReactNode;
}

interface OptionGroupProps<T> {
  label: string;
  options: Option<T>[];
  value: T | null;
  onChange: (value: T) => void;
  variant?: "rows" | "segmented";
  busy?: boolean;
  className?: string;
}

const NEXT_KEYS = ["ArrowDown", "ArrowRight"];
const PREVIOUS_KEYS = ["ArrowUp", "ArrowLeft"];

function StatusIcon({ status, checked }: { status: OptionStatus; checked: boolean }) {
  const icon = "mt-px size-4 shrink-0";
  switch (status) {
    case "checking":
      return (
        <Loader2 aria-hidden="true" className={cn(icon, "animate-spin text-muted-foreground")} />
      );
    case "unavailable":
      return <Ban aria-hidden="true" className={cn(icon, "text-muted-foreground")} />;
    case "inconclusive":
      return <TriangleAlert aria-hidden="true" className={cn(icon, "text-warning")} />;
    case "available":
      return checked ? (
        <CircleDot aria-hidden="true" className={cn(icon, "text-primary")} />
      ) : (
        <Circle aria-hidden="true" className={cn(icon, "text-input")} />
      );
  }
}

export function OptionGroup<T>({
  label,
  options,
  value,
  onChange,
  variant = "rows",
  busy,
  className,
}: OptionGroupProps<T>) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const checkedIndex = options.findIndex((o) => o.value === value);
  const tabStop = checkedIndex >= 0 ? checkedIndex : 0;

  function choose(index: number) {
    const option = options[index];
    if ((option.status ?? "available") === "available" && option.value !== value) {
      onChange(option.value);
    }
  }

  function onKeyDown(e: KeyboardEvent, index: number) {
    const step = NEXT_KEYS.includes(e.key) ? 1 : PREVIOUS_KEYS.includes(e.key) ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (index + step + options.length) % options.length;
    refs.current[next]?.focus();
    choose(next);
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-busy={busy || undefined}
      className={cn(
        variant === "rows"
          ? "flex flex-col gap-1.5"
          : "inline-flex flex-wrap gap-0.5 self-start rounded-lg bg-muted p-[3px]",
        className,
      )}
    >
      {options.map((option, i) => {
        const status = option.status ?? "available";
        const unavailable = status !== "available";
        const checked = i === checkedIndex;
        const titleId = `${id}-${option.key}-title`;
        const descriptionId = option.description
          ? (option.descriptionId ?? `${id}-${option.key}-description`)
          : undefined;
        const describedBy = [descriptionId, option.describedBy].filter(Boolean).join(" ");
        const common = {
          ref: (el: HTMLButtonElement | null) => {
            refs.current[i] = el;
          },
          type: "button" as const,
          role: "radio",
          "aria-checked": checked,
          "aria-disabled": unavailable || undefined,
          "aria-describedby": describedBy || undefined,
          tabIndex: i === tabStop ? 0 : -1,
          onClick: () => choose(i),
          onKeyDown: (e: KeyboardEvent) => onKeyDown(e, i),
        };

        if (variant === "segmented") {
          return (
            <button
              key={option.key}
              {...common}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-md px-3 text-[13px] font-medium text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                checked && "bg-card text-foreground shadow-sm",
                unavailable && "cursor-not-allowed font-normal",
              )}
            >
              {unavailable && <Ban aria-hidden="true" className="size-3" />}
              {option.title}
            </button>
          );
        }

        const row = (
          <button
            key={option.key}
            {...common}
            aria-labelledby={titleId}
            className={cn(
              "flex w-full items-start gap-2.5 rounded-md border border-border bg-card px-2.5 py-[7px] text-left outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
              checked && "border-primary ring-1 ring-primary ring-inset",
              unavailable && "cursor-not-allowed bg-muted",
            )}
          >
            <StatusIcon status={status} checked={checked} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-[13px] leading-[18px] font-medium">
                <span
                  id={titleId}
                  className={cn("flex items-center gap-2", unavailable && "text-muted-foreground")}
                >
                  {option.title}
                </span>
                {option.end && (
                  <span className="ml-auto text-xs font-normal text-muted-foreground">
                    {option.end}
                  </span>
                )}
              </span>
              {option.description && (
                <span id={descriptionId} className="block text-xs text-muted-foreground">
                  {option.description}
                </span>
              )}
            </span>
          </button>
        );
        return option.after ? (
          <div key={option.key} className="flex items-stretch gap-1.5">
            {row}
            {option.after}
          </div>
        ) : (
          row
        );
      })}
    </div>
  );
}

/** The "Lossless, instant" badge, part of a remux row's name. */
export function LosslessBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-success px-1.5 text-xs leading-4 font-medium text-success">
      Lossless, instant
    </span>
  );
}
