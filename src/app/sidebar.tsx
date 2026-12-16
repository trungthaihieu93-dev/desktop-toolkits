import { Info, LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import { groupByCategory, type ToolDefinition } from "@/tools/registry";
import { blockedReason } from "./engine-text";
import { hrefFor, type Route } from "./router";
import { engineFor, type EngineStates } from "./use-engine-status";

const itemClass =
  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground hover:bg-muted";
const currentClass =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground hover:bg-sidebar-accent";

interface SidebarProps {
  tools: ToolDefinition[];
  route: Route;
  engines: EngineStates;
  onAbout: () => void;
}

export function Sidebar({ tools, route, engines, onAbout }: SidebarProps) {
  const atCatalogue = route.kind === "catalogue";
  return (
    <nav
      aria-label="Tools"
      className="flex w-58 shrink-0 flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2"
    >
      <div className="px-2 pt-2 pb-3 font-semibold">Desktop Toolkits</div>
      <a
        href={hrefFor({ kind: "catalogue" })}
        aria-current={atCatalogue ? "page" : undefined}
        className={cn(itemClass, atCatalogue && currentClass)}
      >
        <LayoutGrid aria-hidden="true" className="size-4" />
        Catalogue
      </a>
      {groupByCategory(tools).map((group) => (
        <div key={group.id} role="group" aria-label={group.label} className="flex flex-col gap-0.5">
          <div className="px-2 pt-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {group.label}
          </div>
          {group.tools.map((tool) => {
            const Icon = tool.icon;
            const current = route.kind === "tool" && route.toolId === tool.id;
            const engine = engineFor(engines, tool.engine);
            if (tool.engine && engine.kind === "unavailable") {
              return (
                <span
                  key={tool.id}
                  aria-disabled="true"
                  title={blockedReason(tool.engine, engine) ?? undefined}
                  className={cn(
                    itemClass,
                    "cursor-not-allowed text-muted-foreground hover:bg-transparent",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4" />
                  {tool.title}
                </span>
              );
            }
            return (
              <a
                key={tool.id}
                href={hrefFor({ kind: "tool", toolId: tool.id })}
                aria-current={current ? "page" : undefined}
                className={cn(itemClass, current && currentClass)}
              >
                <Icon aria-hidden="true" className="size-4" />
                {tool.title}
              </a>
            );
          })}
        </div>
      ))}
      <button type="button" onClick={onAbout} className={cn(itemClass, "mt-auto")}>
        <Info aria-hidden="true" className="size-4" />
        About Desktop Toolkits
      </button>
    </nav>
  );
}
