import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { EngineKind } from "@/lib/ipc";
import { engineTitle, packageOf } from "./engine-text";

interface EngineErrorProps {
  engine: EngineKind;
  detail: string | null;
  missingLibrary: string | null;
  /** Tools that use another engine and still work, named when a system library is missing, so
   *  the user knows the rest of the app is fine. */
  stillWorking?: string[];
}

function stillWorkingSentence(tools: string[]): string | null {
  if (tools.length === 0) return null;
  const names =
    tools.length === 1 ? tools[0] : `${tools.slice(0, -1).join(", ")} and ${tools.at(-1)}`;
  return `The ${names} still ${tools.length === 1 ? "works" : "work"}.`;
}

export function EngineError({
  engine,
  detail,
  missingLibrary,
  stillWorking = [],
}: EngineErrorProps) {
  const still = stillWorkingSentence(stillWorking);
  return (
    <Alert role="alert">
      <TriangleAlert aria-hidden="true" className="text-warning" />
      <AlertTitle>{engineTitle(engine)}</AlertTitle>
      <AlertDescription>
        {missingLibrary ? (
          // Reinstalling cannot help: the library belongs to the system.
          <p>
            It needs the system library {missingLibrary}, which is missing. Install{" "}
            {packageOf(missingLibrary)} with your package manager, then restart Desktop Toolkits.
            {still && ` ${still}`}
          </p>
        ) : (
          <>
            <p>
              {engine === "audio"
                ? "The FFmpeg component bundled with Desktop Toolkits could not be started."
                : "The video engine bundled with Desktop Toolkits could not be started."}{" "}
              Reinstall the app to restore it.
            </p>
            {detail && <p className="text-xs">{detail}</p>}
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}
