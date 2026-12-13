import { Loader2 } from "lucide-react";
import { groupByCategory, type ToolDefinition } from "@/tools/registry";
import { EngineError } from "./engine-error";
import { PageHeader } from "./page-header";
import { hrefFor } from "./router";
import type { EngineState } from "./use-engine-status";

const cardClass =
  "flex flex-col items-start gap-1 rounded-lg border border-border bg-card p-4 text-left text-card-foreground";

export function ToolCatalogue({ tools, engine }: { tools: ToolDefinition[]; engine: EngineState }) {
  return (
    <>
      <PageHeader title="Catalogue" description="Small tools that each do one job." />
      <div className="flex flex-col gap-4 overflow-y-auto p-6">
        {engine.kind === "unavailable" && <EngineError detail={engine.detail} />}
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
                const blocked = tool.needsEngine && engine.kind !== "available";
                if (blocked) {
                  const checking = engine.kind === "checking";
                  return (
                    <div
                      key={tool.id}
                      aria-disabled="true"
                      title={
                        checking ? "Starting the media engine…" : "The media engine is unavailable"
                      }
                      className={`${cardClass} cursor-not-allowed opacity-60`}
                    >
                      {body}
                      {checking && (
                        <Loader2
                          aria-label="Starting the media engine"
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
