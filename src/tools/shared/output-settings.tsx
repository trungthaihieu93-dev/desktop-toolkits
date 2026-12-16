import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AppError } from "@/lib/ipc";
import { cn } from "@/lib/utils";

const MP3_TOKENS = "{name} {title} {artist} {album} {index} {count} {start}";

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
  /** The template tokens to list. */
  tokens?: string;
  /** False: no visible heading (the region is still named "Output"), fields in two columns. */
  heading?: boolean;
  /** An output name that would be the source file: marked in the preview and explained. */
  sourceClash?: string | null;
}

export function OutputSettings(props: OutputSettingsProps) {
  const templateInvalid = props.templateError?.code === "invalidTemplate";
  const heading = props.heading ?? true;
  const clash = props.sourceClash ?? null;
  const fileNames = clash
    ? [clash, ...props.fileNames.filter((n) => n !== clash)]
    : props.fileNames;
  const describedBy = clash ? "source-clash" : props.blocker ? "split-blocker" : undefined;
  const fields = (
    <>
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
            Tokens: {props.tokens ?? MP3_TOKENS}. Add :02 to pad the index, as in {"{index:02}"}.
          </p>
        )}
      </div>
      {props.templateError && !templateInvalid && !clash && (
        <p role="alert" className="text-xs text-destructive">
          {props.templateError.message}
        </p>
      )}
    </>
  );
  const preview = (
    <>
      <div className="flex min-h-16 flex-1 flex-col gap-1">
        <span className="text-[13px] font-medium" aria-hidden="true">
          Preview
        </span>
        <ul
          aria-label="File name preview"
          aria-describedby={clash ? "source-clash" : undefined}
          className="tabular min-h-0 flex-1 overflow-auto rounded-md border border-border bg-muted px-2.5 py-1.5 text-[13px]"
        >
          {fileNames.map((name) => (
            <li key={name} className={cn(name === clash && "text-destructive")}>
              {name}
            </li>
          ))}
        </ul>
        {clash && (
          <p id="source-clash" role="alert" className="text-xs text-destructive">
            “{clash}” is the source file, which is never overwritten. Change the template or the
            folder.
          </p>
        )}
      </div>
      <div className="flex items-center justify-end gap-3">
        {props.blocker && !clash && (
          <span id="split-blocker" className="text-xs text-muted-foreground">
            {props.blocker}
          </span>
        )}
        <Button
          disabled={props.blocker !== null}
          aria-describedby={describedBy}
          onClick={props.onSplit}
        >
          Split into {props.segmentCount} {props.segmentCount === 1 ? "file" : "files"}
        </Button>
      </div>
    </>
  );
  if (!heading) {
    return (
      <section
        aria-label="Output"
        className="grid min-h-0 grid-cols-1 gap-x-4 gap-y-2.5 min-[1100px]:grid-cols-2"
      >
        <div className="flex min-w-0 flex-col gap-2.5">{fields}</div>
        <div className="flex min-h-0 min-w-0 flex-col gap-2.5">{preview}</div>
      </section>
    );
  }
  return (
    <section aria-labelledby="output-title" className="flex min-h-0 flex-col gap-2.5">
      <h2 id="output-title" className="text-base font-semibold">
        Output
      </h2>
      {fields}
      {preview}
    </section>
  );
}
