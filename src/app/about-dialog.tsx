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
import {
  AUDIO_ENGINE_SOURCE_URL,
  FFMPEG_VERSION,
  LGPL_TEXT,
  VIDEO_ENGINE_SOURCE_URL,
  VIDEO_LIBRARIES,
} from "./third-party";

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
            This app includes two builds of <strong>FFmpeg {FFMPEG_VERSION}</strong>, one for audio
            and one for video, licensed under the GNU Lesser General Public License version 2.1 or
            later. FFmpeg is a trademark of Fabrice Bellard.
          </p>
          <div
            role="region"
            aria-label="GNU Lesser General Public License text"
            tabIndex={0}
            className="h-24 overflow-auto rounded-md border border-border bg-muted px-2.5 py-2 text-xs text-muted-foreground"
          >
            <pre className="font-sans whitespace-pre-wrap">{LGPL_TEXT}</pre>
          </div>
          <p className="flex flex-wrap gap-x-4">
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => void openExternal(AUDIO_ENGINE_SOURCE_URL)}
            >
              Source of the audio engine
            </Button>
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => void openExternal(VIDEO_ENGINE_SOURCE_URL)}
            >
              Source of the video engine
            </Button>
          </p>
          <p>The video engine also includes these libraries:</p>
          <ul aria-label="Libraries in the video engine" className="flex flex-col gap-0.5">
            {VIDEO_LIBRARIES.map((library) => (
              <li key={library.name}>
                <strong>
                  {library.name} {library.version}
                </strong>
                , {library.licence}
              </li>
            ))}
          </ul>
          <div
            role="region"
            aria-label="Licences of the video engine's libraries"
            tabIndex={0}
            className="h-24 overflow-auto rounded-md border border-border bg-muted px-2.5 py-2 text-xs text-muted-foreground"
          >
            {VIDEO_LIBRARIES.map((library) => (
              <pre key={library.name} className="mb-3 font-sans whitespace-pre-wrap">
                {`${library.name}\n\n${library.text}`}
              </pre>
            ))}
          </div>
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
