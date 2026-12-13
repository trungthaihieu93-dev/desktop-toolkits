import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function EngineError({ detail }: { detail: string | null }) {
  return (
    <Alert role="alert">
      <TriangleAlert aria-hidden="true" className="text-warning" />
      <AlertTitle>Media engine unavailable</AlertTitle>
      <AlertDescription>
        <p>
          The FFmpeg component bundled with Desktop Toolkits could not be started. Reinstall the app
          to restore it.
        </p>
        {detail && <p className="text-xs">{detail}</p>}
      </AlertDescription>
    </Alert>
  );
}
