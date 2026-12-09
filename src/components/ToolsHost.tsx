/**
 * Standalone tools that need no data table (power and sample size; correcting a list of P values). They keep
 * their own small store: call openTool("power") or openTool("pvalues"), and render <ToolsHost /> once in the app.
 */
import { create } from "zustand";
import { PowerDialog } from "./PowerDialog";
import { PValueTool } from "./PValueTool";
import { MethodsDialog } from "./MethodsDialog";
import { TestGuide } from "./TestGuide";
import { ChangeHistory } from "./ChangeHistory";
import { ReuseDialog } from "./ReuseDialog";

export type ToolId = "power" | "pvalues" | "methods" | "guide" | "history" | "reuse";

/** `arg`: an analysis id for "methods" (start with that analysis only). */
export const useTools = create<{ tool: ToolId | null; arg?: string }>(() => ({ tool: null }));

export function openTool(tool: ToolId, arg?: string) {
  useTools.setState({ tool, arg });
}

export function ToolsHost() {
  const tool = useTools((s) => s.tool);
  const arg = useTools((s) => s.arg);
  const close = () => useTools.setState({ tool: null, arg: undefined });
  if (tool === "reuse") return <ReuseDialog onClose={close} />;
  if (tool === "history") return <ChangeHistory onClose={close} />;
  if (tool === "guide") return <TestGuide onClose={close} />;
  if (tool === "methods") return <MethodsDialog onClose={close} analysisId={arg} />;
  if (tool === "power") return <PowerDialog onClose={close} />;
  if (tool === "pvalues") return <PValueTool onClose={close} />;
  return null;
}
