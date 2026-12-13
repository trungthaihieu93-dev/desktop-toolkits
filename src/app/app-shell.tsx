import { useState } from "react";
import { tools as registryTools, type ToolDefinition } from "@/tools/registry";
import { AboutDialog } from "./about-dialog";
import { useHashRoute } from "./router";
import { Sidebar } from "./sidebar";
import { ToolCatalogue } from "./tool-catalogue";
import { ToolView } from "./tool-view";
import { useEngineStatus } from "./use-engine-status";

/** The frame around every tool. It renders entirely from the tool registry. */
export function AppShell({ tools = registryTools }: { tools?: ToolDefinition[] }) {
  const route = useHashRoute();
  const engine = useEngineStatus();
  const [aboutOpen, setAboutOpen] = useState(false);
  const tool = route.kind === "tool" ? tools.find((t) => t.id === route.toolId) : undefined;

  return (
    <div className="flex h-screen min-h-0 bg-background text-foreground">
      <Sidebar
        tools={tools}
        route={tool ? route : { kind: "catalogue" }}
        engine={engine}
        onAbout={() => setAboutOpen(true)}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {tool ? (
          <ToolView tool={tool} engine={engine} />
        ) : (
          <ToolCatalogue tools={tools} engine={engine} />
        )}
      </main>
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
