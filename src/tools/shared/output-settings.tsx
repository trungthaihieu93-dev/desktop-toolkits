import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AppError } from "@/lib/ipc";

const TOKENS = "{name} {title} {artist} {album} {index} {count} {start}";

interface OutputSettingsProps {
  folder: string | null;
  template: string;
  templateError: AppError | null;
  fileNames: string[];
  segmentCount: number;
  blocker: string | null;
  onChooseFolder: () => void;
  onTemplateChange: (template: string) => void;
  onSplit: () => void;
}

export function OutputSettings(props: OutputSettingsProps) {
  const templateInvalid = props.templateError?.code === "invalidTemplate";
  return (
    <section aria-labelledby="output-title" className="flex min-h-0 flex-col gap-2.5">
      <h2 id="output-title" className="text-base font-semibold">
        Output
      </h2>
      <div className="flex flex-col gap-1">
        <Label htmlFor="output-folder">Folder</Label>
        <div className="flex gap-2">
          <Input
            id="output-folder"
            readOnly
            value={props.folder ?? ""}
            aria-label="Output folder"
          />
          <Button variant="outline" onClick={props.onChooseFolder}>
            Change…
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="name-template">File name template</Label>
        <Input
          id="name-template"
          aria-label="File name template"
          aria-invalid={templateInvalid || undefined}
          aria-describedby="name-template-help"
          value={props.template}
          onChange={(e) => props.onTemplateChange(e.target.value)}
        />
        {templateInvalid ? (
          <p id="name-template-help" role="alert" className="text-xs text-destructive">
            {props.templateError?.message}
          </p>
        ) : (
          <p id="name-template-help" className="text-xs text-muted-foreground">
            Tokens: {TOKENS}. Add :02 to pad the index, as in {"{index:02}"}.
          </p>
        )}
      </div>
      {props.templateError && !templateInvalid && (
        <p role="alert" className="text-xs text-destructive">
          {props.templateError.message}
        </p>
      )}
      <div className="flex min-h-16 flex-1 flex-col gap-1">
        <span className="text-[13px] font-medium" aria-hidden="true">
          Preview
        </span>
        <ul
          aria-label="File name preview"
          className="tabular min-h-0 flex-1 overflow-auto rounded-md border border-border bg-muted px-2.5 py-1.5 text-[13px]"
        >
          {props.fileNames.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </div>
      <div className="flex items-center justify-end gap-3">
        {props.blocker && (
          <span id="split-blocker" className="text-xs text-muted-foreground">
            {props.blocker}
          </span>
        )}
        <Button
          disabled={props.blocker !== null}
          aria-describedby={props.blocker ? "split-blocker" : undefined}
          onClick={props.onSplit}
        >
          Split into {props.segmentCount} {props.segmentCount === 1 ? "file" : "files"}
        </Button>
      </div>
    </section>
  );
}
