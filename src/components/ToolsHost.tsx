/**
 * Standalone tools that need no data table (power and sample size; correcting a list of P values). They keep
 * their own small store: call openTool("power") or openTool("pvalues"), and render <ToolsHost /> once in the app.
 */
import { create } from "zustand";
import { PowerDialog } from "./PowerDialog";
import { PValueTool } from "./PValueTool";

export type ToolId = "power" | "pvalues";

export const useTools = create<{ tool: ToolId | null }>(() => ({ tool: null }));

export function openTool(tool: ToolId) {
  useTools.setState({ tool });
}

export function ToolsHost() {
  const tool = useTools((s) => s.tool);
  const close = () => useTools.setState({ tool: null });
  if (tool === "power") return <PowerDialog onClose={close} />;
  if (tool === "pvalues") return <PValueTool onClose={close} />;
  return null;
}
