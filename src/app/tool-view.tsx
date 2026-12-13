import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import type { ToolDefinition } from "@/tools/registry";
import { EngineError } from "./engine-error";
import { PageHeader } from "./page-header";
import type { EngineState } from "./use-engine-status";

function Pending({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center gap-2 p-6 text-muted-foreground">
      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
      {label}
    </div>
  );
}

export function ToolView({ tool, engine }: { tool: ToolDefinition; engine: EngineState }) {
  const Tool = tool.component;
  if (tool.needsEngine && engine.kind !== "available") {
    return (
      <>
        <PageHeader title={tool.title} description={tool.description} />
        {engine.kind === "checking" ? (
          <Pending label="Starting the media engine…" />
        ) : (
          <div className="p-6">
            <EngineError detail={engine.detail} />
          </div>
        )}
      </>
    );
  }
  return (
    <Suspense fallback={<Pending label={`Loading ${tool.title}…`} />}>
      <Tool />
    </Suspense>
  );
}
