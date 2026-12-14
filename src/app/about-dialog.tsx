import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { appVersion, openExternal } from "@/lib/ipc";
import { FFMPEG_SOURCE_URL, FFMPEG_VERSION, LGPL_TEXT } from "./third-party";

export function AboutDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!open || version) return;
    appVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, [open, version]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="flex-row items-center gap-3 text-left">
          <div
            aria-hidden="true"
            className="grid size-11 place-items-center rounded-lg bg-primary font-bold text-primary-foreground"
          >
            DT
          </div>
          <div>
            <DialogTitle>
              <span className="sr-only">About</span> Desktop Toolkits
            </DialogTitle>
            <DialogDescription className="tabular">
              {version ? `Version ${version}` : "Version unknown"}
            </DialogDescription>
          </div>
        </DialogHeader>
        <section aria-labelledby="third-party" className="flex flex-col gap-2">
          <h3 id="third-party" className="text-[13px] font-medium">
            Third-party software
          </h3>
          <p>
            This app includes <strong>FFmpeg {FFMPEG_VERSION}</strong>, licensed under the GNU
            Lesser General Public License version 2.1 or later. FFmpeg is a trademark of Fabrice
            Bellard.
          </p>
          <div
            role="region"
            aria-label="GNU Lesser General Public License text"
            tabIndex={0}
            className="h-24 overflow-auto rounded-md border border-border bg-muted px-2.5 py-2 text-xs text-muted-foreground"
          >
            <pre className="font-sans whitespace-pre-wrap">{LGPL_TEXT}</pre>
          </div>
          <p>
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => void openExternal(FFMPEG_SOURCE_URL)}
            >
              FFmpeg source code for this version
            </Button>
          </p>
          <p className="text-xs text-muted-foreground">
            Inter typeface © The Inter Project Authors, SIL Open Font License 1.1.
          </p>
        </section>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
