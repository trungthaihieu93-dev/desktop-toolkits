import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AppError, SilenceOptions } from "@/lib/ipc";
import type { IntervalSettings, Mode } from "./split-types";

interface ModePanelProps {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  hasSelectedMarker: boolean;
  suggestionCount: number;
  silence: SilenceOptions;
  silenceRunning: boolean;
  silenceError: AppError | null;
  interval: IntervalSettings;
  intervalError: AppError | null;
  onAddMarker: () => void;
  onDeleteMarker: () => void;
  onSilenceChange: (options: Partial<SilenceOptions>) => void;
  onDetectSilence: () => void;
  onCancelSilence: () => void;
  onAcceptSuggestions: () => void;
  onDiscardSuggestions: () => void;
  onIntervalChange: (settings: Partial<IntervalSettings>) => void;
  onGenerate: () => void;
  /** The tabs, in order; a tool without silence detection leaves it out. */
  tabs?: Mode[];
  addMarkerLabel?: string;
  manualHint?: string;
}

const TAB_LABELS: Record<Mode, string> = {
  manual: "Manual",
  silence: "Silence",
  interval: "Interval",
};

function number(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function ModePanel(props: ModePanelProps) {
  const tabs = props.tabs ?? ["manual", "silence", "interval"];
  const suggestions = props.suggestionCount > 0 && (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">
        {props.suggestionCount} {props.suggestionCount === 1 ? "marker" : "markers"} suggested
      </span>
      <Button variant="outline" onClick={props.onAcceptSuggestions}>
        Accept all
      </Button>
      <Button variant="ghost" onClick={props.onDiscardSuggestions}>
        Discard all
      </Button>
    </div>
  );

  return (
    <Tabs value={props.mode} onValueChange={(v) => props.onModeChange(v as Mode)}>
      <TabsList aria-label="How to place markers">
        {tabs.map((tab) => (
          <TabsTrigger key={tab} value={tab}>
            {TAB_LABELS[tab]}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="manual" className="flex flex-col gap-2 pt-2">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={props.onAddMarker}>
            {props.addMarkerLabel ?? "Add marker at playhead"}
          </Button>
          <Button
            variant="outline"
            disabled={!props.hasSelectedMarker}
            onClick={props.onDeleteMarker}
          >
            Delete marker
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {props.manualHint ??
            "Drag markers on the waveform, or select one and use ← → to move it by one frame."}
        </p>
        {suggestions}
      </TabsContent>

      {tabs.includes("silence") && (
        <TabsContent value="silence" className="flex flex-col gap-2 pt-2">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="silence-threshold">Threshold</Label>
              <span className="flex items-center gap-1.5">
                <Input
                  id="silence-threshold"
                  type="number"
                  min={-90}
                  max={-10}
                  step={1}
                  className="w-20 tabular"
                  aria-label="Silence threshold in decibels"
                  value={props.silence.thresholdDb}
                  onChange={(e) => props.onSilenceChange({ thresholdDb: number(e.target.value) })}
                />
                dB
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="silence-duration">Minimum silence</Label>
              <span className="flex items-center gap-1.5">
                <Input
                  id="silence-duration"
                  type="number"
                  min={0.1}
                  max={30}
                  step={0.1}
                  className="w-20 tabular"
                  aria-label="Minimum silence in seconds"
                  value={props.silence.minDurationSecs}
                  onChange={(e) =>
                    props.onSilenceChange({ minDurationSecs: number(e.target.value) })
                  }
                />
                s
              </span>
            </div>
            {props.silenceRunning ? (
              <Button variant="outline" onClick={props.onCancelSilence}>
                <Loader2 aria-hidden="true" className="animate-spin" />
                Cancel detection
              </Button>
            ) : (
              <Button variant="outline" onClick={props.onDetectSilence}>
                Detect silence
              </Button>
            )}
          </div>
          {props.silenceRunning && (
            <p role="status" className="text-muted-foreground">
              Detecting silence…
            </p>
          )}
          {props.silenceError && (
            <p role="alert" className="text-xs text-destructive">
              {props.silenceError.message}
            </p>
          )}
          {suggestions}
        </TabsContent>
      )}

      <TabsContent value="interval" className="flex flex-col gap-2 pt-2">
        <fieldset className="flex flex-wrap items-end gap-4">
          <legend className="sr-only">Split by</legend>
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-1.5 text-[13px] font-medium">
              <input
                type="radio"
                name="interval-kind"
                checked={props.interval.kind === "every"}
                onChange={() => props.onIntervalChange({ kind: "every" })}
              />
              Every
            </label>
            <span className="flex items-center gap-1.5">
              <Input
                type="number"
                min={0}
                className="w-16 tabular"
                aria-label="Minutes"
                disabled={props.interval.kind !== "every"}
                value={props.interval.minutes}
                onChange={(e) => props.onIntervalChange({ minutes: number(e.target.value) })}
              />
              min
              <Input
                type="number"
                min={0}
                max={59}
                className="w-16 tabular"
                aria-label="Seconds"
                disabled={props.interval.kind !== "every"}
                value={props.interval.seconds}
                onChange={(e) => props.onIntervalChange({ seconds: number(e.target.value) })}
              />
              s
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-1.5 text-[13px] font-medium">
              <input
                type="radio"
                name="interval-kind"
                checked={props.interval.kind === "parts"}
                onChange={() => props.onIntervalChange({ kind: "parts" })}
              />
              Equal parts
            </label>
            <Input
              type="number"
              min={2}
              max={999}
              className="w-20 tabular"
              aria-label="Number of parts"
              disabled={props.interval.kind !== "parts"}
              value={props.interval.parts}
              onChange={(e) => props.onIntervalChange({ parts: number(e.target.value) })}
            />
          </div>
          <Button variant="outline" onClick={props.onGenerate}>
            Generate markers
          </Button>
        </fieldset>
        {props.intervalError && (
          <p role="alert" className="text-xs text-destructive">
            {props.intervalError.message}
          </p>
        )}
      </TabsContent>
    </Tabs>
  );
}
