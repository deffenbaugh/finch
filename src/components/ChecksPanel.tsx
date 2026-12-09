import React from "react";
import { AlertTriangle, CheckCircle2, Lightbulb, X } from "lucide-react";
import { useStore } from "../store/project";
import { activeFindings, type Finding } from "../lib/mistakes";

function applyFix(f: Finding) {
  if (!f.fix) return;
  useStore.getState().apply(f.fix.apply);
  window.dispatchEvent(new CustomEvent("op-toast", { detail: f.fix.label }));
}

function dismiss(f: Finding) {
  useStore.getState().apply((d) => {
    d.dismissedChecks = [...new Set([...(d.dismissedChecks ?? []), f.id])];
  });
}

/** One finding: what may be wrong, why, and what to do. */
export function FindingItem({ f, showGo = true, onGo }: { f: Finding; showGo?: boolean; onGo?: () => void }) {
  const select = useStore((s) => s.select);
  return (
    <li className="flex items-start gap-2 py-1.5">
      <span className="mt-[2px] shrink-0" aria-label={f.level === "warning" ? "Warning" : "Tip"}>
        {f.level === "warning" ? <AlertTriangle size={13} className="text-[#b26a00]" /> : <Lightbulb size={13} className="text-[#2f6db5]" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-medium text-[#22385a]">{f.title}</div>
        <div className="selectable text-[#4f6479]">{f.detail}</div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {f.fix && (
            <button className="btn h-[20px] !px-2 text-[11px]" onClick={() => applyFix(f)}>
              {f.fix.label}
            </button>
          )}
          {showGo && (
            <button className="btn h-[20px] !px-2 text-[11px]" onClick={() => (select(f.target), onGo?.())}>
              Show
            </button>
          )}
          <button className="h-[20px] rounded px-2 text-[11px] text-[#7a8796] hover:bg-[#e8eef5]" title="Hide this until it is shown again from the list" onClick={() => dismiss(f)}>
            Dismiss
          </button>
        </div>
      </div>
    </li>
  );
}

/** Status-bar button with the number of findings; opens the list. */
export function ChecksIndicator() {
  const project = useStore((s) => s.project);
  const findings = React.useMemo(() => activeFindings(project), [project]);
  const dismissed = project.dismissedChecks?.length ?? 0;
  // ?checks=1 opens the list on load (deep link for automated visual checks)
  const [open, setOpen] = React.useState(() => new URLSearchParams(window.location.search).get("checks") === "1");
  const warnings = findings.filter((f) => f.level === "warning").length;
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  if (!project.tables.length) return null;
  return (
    <div ref={ref} className="relative">
      <button
        className={`flex items-center gap-1 rounded px-1.5 ${findings.length ? "text-[#8a5200] hover:bg-[#f6ecd6]" : "hover:bg-[#dde5ef]"}`}
        aria-expanded={open}
        title="Common mistakes in analysis and reporting, checked as you work"
        onClick={() => setOpen(!open)}
      >
        {findings.length ? <AlertTriangle size={11} /> : <CheckCircle2 size={11} className="text-[#2e7d32]" />}
        {findings.length ? `${findings.length} thing${findings.length === 1 ? "" : "s"} to check` : "No problems spotted"}
      </button>
      {open && (
        <div role="dialog" aria-label="Things to check" className="absolute bottom-[24px] left-0 z-50 w-[420px] rounded border border-sp-border bg-white text-[12px] shadow-lg">
          <div className="flex items-center border-b border-sp-border bg-[#f5f8fb] px-3 py-1.5">
            <span className="font-semibold text-[#1d3557]">Things to check</span>
            <span className="ml-2 text-[#7a8796]">{warnings ? `${warnings} likely problem${warnings === 1 ? "" : "s"}` : ""}</span>
            <button className="ml-auto rounded p-0.5 hover:bg-[#e8eef5]" aria-label="Close" onClick={() => setOpen(false)}>
              <X size={13} />
            </button>
          </div>
          <div className="max-h-[50vh] overflow-auto px-3 pb-1">
            {findings.length ? (
              <ul className="divide-y divide-[#edf1f6]">
                {findings.map((f) => (
                  <FindingItem key={f.id} f={f} onGo={() => setOpen(false)} />
                ))}
              </ul>
            ) : (
              <div className="py-3 text-[#4f6479]">Finch looks over your analyses and graphs for common slips: paired data analyzed as unpaired, uncorrected multiple comparisons, unlabeled SEM bars and more. Nothing to flag right now.</div>
            )}
          </div>
          {dismissed > 0 && (
            <div className="border-t border-sp-border px-3 py-1 text-[11px] text-[#7a8796]">
              {dismissed} dismissed ·{" "}
              <button className="underline hover:text-[#22385a]" onClick={() => useStore.getState().apply((d) => void delete d.dismissedChecks)}>
                show them again
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Findings about one analysis or graph, shown above its results. */
export function TargetFindings({ id }: { id: string }) {
  const project = useStore((s) => s.project);
  const findings = React.useMemo(() => activeFindings(project).filter((f) => f.target.id === id), [project, id]);
  if (!findings.length) return null;
  return (
    <ul className="mb-4 rounded border border-[#ecd9a8] bg-[#fffaf0] px-3 py-0.5 text-[12px]">
      {findings.map((f) => (
        <FindingItem key={f.id} f={f} showGo={false} />
      ))}
    </ul>
  );
}
