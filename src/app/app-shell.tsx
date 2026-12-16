import { useState } from "react";
import { tools as registryTools, type ToolDefinition } from "@/tools/registry";
import { AboutDialog } from "./about-dialog";
import { useHashRoute } from "./router";
import { Sidebar } from "./sidebar";
import { ToolCatalogue } from "./tool-catalogue";
import { ToolView } from "./tool-view";
import { engineFor, stillWorking, useEngineStatus } from "./use-engine-status";

/** The frame around every tool. It renders entirely from the tool registry. */
export function AppShell({ tools = registryTools }: { tools?: ToolDefinition[] }) {
  const route = useHashRoute();
  const engines = useEngineStatus();
  const [aboutOpen, setAboutOpen] = useState(false);
  const tool = route.kind === "tool" ? tools.find((t) => t.id === route.toolId) : undefined;

  return (
    <div className="flex h-screen min-h-0 bg-background text-foreground">
      <Sidebar
        tools={tools}
        route={tool ? route : { kind: "catalogue" }}
        engines={engines}
        onAbout={() => setAboutOpen(true)}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {tool ? (
          <ToolView
            tool={tool}
            engine={engineFor(engines, tool.engine)}
            stillWorking={tool.engine ? stillWorking(tools, engines, tool.engine) : []}
          />
        ) : (
          <ToolCatalogue tools={tools} engines={engines} />
        )}
      </main>
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
