import { Loader2 } from "lucide-react";
import type { EngineKind } from "@/lib/ipc";
import { groupByCategory, type ToolDefinition } from "@/tools/registry";
import { EngineError } from "./engine-error";
import { blockedReason, engineChecking } from "./engine-text";
import { PageHeader } from "./page-header";
import { hrefFor } from "./router";
import { engineFor, stillWorking, type EngineStates } from "./use-engine-status";

const cardClass =
  "flex flex-col items-start gap-1 rounded-lg border border-border bg-card p-4 text-left text-card-foreground";

export function ToolCatalogue({
  tools,
  engines,
}: {
  tools: ToolDefinition[];
  engines: EngineStates;
}) {
  // One alert per unavailable engine that a listed tool needs, in registry order.
  const needed = [...new Set(tools.map((t) => t.engine))].filter(
    (e): e is EngineKind => e !== null,
  );
  return (
    <>
      <PageHeader title="Catalogue" description="Small tools that each do one job." />
      <div className="flex flex-col gap-4 overflow-y-auto p-6">
        {needed.map((engine) => {
          const state = engines[engine];
          return (
            state.kind === "unavailable" && (
              <EngineError
                key={engine}
                engine={engine}
                detail={state.detail}
                missingLibrary={state.missingLibrary}
                stillWorking={stillWorking(tools, engines, engine)}
              />
            )
          );
        })}
        {groupByCategory(tools).map((group) => (
          <section
            key={group.id}
            aria-labelledby={`category-${group.id}`}
            className="flex flex-col gap-2"
          >
            <h2
              id={`category-${group.id}`}
              className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            >
              {group.label}
            </h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
              {group.tools.map((tool) => {
                const Icon = tool.icon;
                const body = (
                  <>
                    <Icon aria-hidden="true" className="mb-1 size-5 text-primary" />
                    <span className="text-base font-semibold">{tool.title}</span>
                    <span className="text-muted-foreground">{tool.description}</span>
                  </>
                );
                const engine = engineFor(engines, tool.engine);
                if (tool.engine && engine.kind !== "available") {
                  return (
                    <div
                      key={tool.id}
                      aria-disabled="true"
                      title={blockedReason(tool.engine, engine) ?? undefined}
                      className={`${cardClass} cursor-not-allowed opacity-60`}
                    >
                      {body}
                      {engine.kind === "checking" && (
                        <Loader2
                          aria-label={engineChecking(tool.engine)}
                          className="size-4 animate-spin"
                        />
                      )}
                    </div>
                  );
                }
                return (
                  <a
                    key={tool.id}
                    href={hrefFor({ kind: "tool", toolId: tool.id })}
                    className={`${cardClass} transition-colors duration-(--duration-fast) hover:border-primary`}
                  >
                    {body}
                  </a>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
