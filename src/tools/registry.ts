// The tool registry: the only place the app shell learns which tools exist. Adding a tool means
// adding an entry here and a folder src/tools/<id>/; the shell needs no change.
import type { LucideIcon } from "lucide-react";
import { Scissors } from "lucide-react";
import { lazy, type ComponentType } from "react";

export type ToolCategory = "multimedia";

/** Categories in the order the catalogue and sidebar show them. */
export const CATEGORIES: { id: ToolCategory; label: string }[] = [
  { id: "multimedia", label: "Multimedia" },
];

export interface ToolDefinition {
  id: string;
  category: ToolCategory;
  title: string;
  description: string;
  icon: LucideIcon;
  /** Whether the tool needs the bundled media engine. */
  needsEngine: boolean;
  component: ComponentType;
}

export const tools: ToolDefinition[] = [
  {
    id: "mp3-splitter",
    category: "multimedia",
    title: "MP3 Splitter",
    description: "Split an MP3 into parts without re-encoding.",
    icon: Scissors,
    needsEngine: true,
    component: lazy(() => import("./mp3-splitter")),
  },
];

/** Tools grouped by category, in category order, skipping empty categories. */
export function groupByCategory(list: ToolDefinition[]) {
  return CATEGORIES.map((category) => ({
    ...category,
    tools: list.filter((tool) => tool.category === category.id),
  })).filter((group) => group.tools.length > 0);
}
