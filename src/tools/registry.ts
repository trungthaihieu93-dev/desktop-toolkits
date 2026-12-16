// The tool registry: the only place the app shell learns which tools exist. Adding a tool means
// adding an entry here and a folder src/tools/<id>/; the shell needs no change.
import type { LucideIcon } from "lucide-react";
import { ArrowRightLeft, Film, Scissors } from "lucide-react";
import { lazy, type ComponentType } from "react";
import type { EngineKind } from "@/lib/ipc";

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
  /** The bundled media engine the tool needs, or null. The shell blocks the tool, with the
   *  reason, until that engine is available; other engines do not affect it. */
  engine: EngineKind | null;
  component: ComponentType;
}

export const tools: ToolDefinition[] = [
  {
    id: "mp3-splitter",
    category: "multimedia",
    title: "MP3 Splitter",
    description: "Split an MP3 into parts without re-encoding.",
    icon: Scissors,
    engine: "audio",
    component: lazy(() => import("./mp3-splitter")),
  },
  {
    id: "video-splitter",
    category: "multimedia",
    title: "Video Splitter",
    description: "Cut a video into parts, losslessly on keyframes or frame-exact.",
    icon: Film,
    engine: "video",
    component: lazy(() => import("./video-splitter")),
  },
  {
    id: "media-converter",
    category: "multimedia",
    title: "Media Converter",
    description: "Convert video and audio between formats.",
    icon: ArrowRightLeft,
    engine: "video",
    component: lazy(() => import("./media-converter")),
  },
];

/** Tools grouped by category, in category order, skipping empty categories. */
export function groupByCategory(list: ToolDefinition[]) {
  return CATEGORIES.map((category) => ({
    ...category,
    tools: list.filter((tool) => tool.category === category.id),
  })).filter((group) => group.tools.length > 0);
}
