import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import type { ToolDefinition } from "@/tools/registry";
import { EngineError } from "./engine-error";
import { engineChecking } from "./engine-text";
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

interface ToolViewProps {
  tool: ToolDefinition;
  /** The state of the engine this tool needs. */
  engine: EngineState;
  /** Tools that use another engine and still work. */
  stillWorking: string[];
}

export function ToolView({ tool, engine, stillWorking }: ToolViewProps) {
  const Tool = tool.component;
  if (tool.engine && engine.kind !== "available") {
    return (
      <>
        <PageHeader title={tool.title} description={tool.description} />
        {engine.kind === "checking" ? (
          <Pending label={`${engineChecking(tool.engine)}…`} />
        ) : (
          <div className="p-6">
            <EngineError
              engine={tool.engine}
              detail={engine.detail}
              missingLibrary={engine.missingLibrary}
              stillWorking={stillWorking}
            />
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
