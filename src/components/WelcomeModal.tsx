import React from "react";
import { Clock, Download, FileSpreadsheet, FileText, FolderOpen, FlaskConical, Link2 } from "lucide-react";
import type { EntryMode, TableKind } from "../types";
import { Modal, NumberInput, Select, TableIcon } from "./common";
import { useStore } from "../store/project";
import { newTable, TABLE_KIND_LABEL } from "../lib/factory";
import { buildSample, SAMPLES, type SampleId } from "../lib/samples";
import { addTable, downloadTemplate, loadProject, newTableFromFile, openProject, openRecent, recentProjects } from "../lib/actions";

const KIND_INFO: Record<TableKind, { title: string; text: string; examples: string }> = {
  xy: { title: "XY", text: "Each point is defined by an X and a Y value. Enter replicate Y values in side-by-side subcolumns.", examples: "Dose-response curves, standard curves, enzyme kinetics, time courses." },
  column: { title: "Column", text: "Each column defines a group. Replicate values are stacked down the rows.", examples: "t tests, one-way ANOVA, before-after comparisons, descriptive statistics." },
  grouped: { title: "Grouped", text: "Two grouping variables: one defines the rows, the other the columns. Replicates in subcolumns.", examples: "Two-way ANOVA (e.g. Treatment × Genotype), grouped bar graphs." },
  contingency: { title: "Contingency", text: "Tabulate the number of subjects that fall in each category (counts, not measurements).", examples: "Fisher's exact test, chi-square, relative risk and odds ratio." },
  nested: { title: "Nested", text: "Each column is a group; each subcolumn is a subject (e.g. a mouse or a donor) and the rows are technical replicates of that subject.", examples: "Nested t test / nested one-way ANOVA for technical vs. biological replicates (cells within mice, wells within experiments); SuperPlots." },
  multivar: { title: "Multiple variables", text: "Each row is one subject (an observation); each column is a different variable measured or recorded on it (age, dose, sex coded 0/1, outcome…).", examples: "Multiple linear regression, multiple logistic regression, Cox regression with covariates, correlation matrix." },
  survival: { title: "Survival", text: "Each row is a subject. X = time to event; enter 1 (event) or 0 (censored) in the group's column.", examples: "Kaplan-Meier curves, log-rank test, hazard ratio." },
};

/** Schematic of the table layout, drawn as a tiny spreadsheet. */
function Diagram({ kind, reps }: { kind: TableKind; reps: number }) {
  const cellW = 26;
  const cellH = 15;
  const cols: Array<{ label: string; fill?: string }> = [];
  const rows = kind === "contingency" ? 2 : kind === "grouped" ? 3 : 5;
  if (kind === "xy") {
    cols.push({ label: "X", fill: "#e3f2e5" });
    ["A", "B"].forEach((g) => Array.from({ length: Math.min(reps, 3) }, (_, i) => cols.push({ label: `${g}:Y${i + 1}` })));
  } else if (kind === "column") ["Ctrl", "Trt A", "Trt B"].forEach((l) => cols.push({ label: l }));
  else if (kind === "multivar") ["Age", "Dose", "Sex", "Resp"].forEach((l) => cols.push({ label: l }));
  else if (kind === "nested") ["Ctl", "Trt"].forEach((g) => Array.from({ length: Math.min(reps, 3) }, (_, i) => cols.push({ label: `${g}:${i + 1}` })));
  else if (kind === "grouped") {
    cols.push({ label: "", fill: "#efe6f5" });
    ["WT", "KO"].forEach((g) => Array.from({ length: Math.min(reps, 3) }, (_, i) => cols.push({ label: `${g}${i + 1}` })));
  } else if (kind === "contingency") {
    cols.push({ label: "", fill: "#fbe9e9" });
    ["Group A", "Group B"].forEach((l) => cols.push({ label: l }));
  } else {
    cols.push({ label: "Days", fill: "#fdf0e3" });
    ["Ctrl", "Drug"].forEach((l) => cols.push({ label: l }));
  }
  const w = cols.length * cellW + 2;
  const h = (rows + 1) * cellH + 2;
  const sample = (r: number, c: number) => {
    if (kind === "survival") return c === 0 ? String([3, 7, 12, 20, 31][r]) : (r + c) % 2 ? (r % 3 ? "1" : "0") : "";
    if (kind === "contingency") return c === 0 ? (r ? "No" : "Yes") : String([14, 6, 9, 11][r * 2 + c - 1]);
    if (kind === "grouped" && c === 0) return ["Veh", "Dr A", "Dr B"][r];
    if (kind === "xy" && c === 0) return String(-9 + r);
    if (kind === "multivar") return [String([61, 54, 72, 49, 66][r]), String([2, 5, 1, 8, 4][r]), String((r * 3) % 2), String([0, 1, 0, 1, 1][r])][c];
    return "";
  };
  return (
    <svg width={Math.min(330, w * 1.25)} viewBox={`0 0 ${w} ${h}`} className="rounded border border-sp-border bg-white">
      {cols.map((c, i) => (
        <g key={i}>
          <rect x={1 + i * cellW} y={1} width={cellW} height={cellH} fill="#dce6f2" stroke="#9fb3c8" strokeWidth={0.5} />
          <text x={1 + i * cellW + cellW / 2} y={11} fontSize={6.5} textAnchor="middle" fill="#1d3557">
            {c.label}
          </text>
          {Array.from({ length: rows }, (_, r) => (
            <g key={r}>
              <rect x={1 + i * cellW} y={1 + (r + 1) * cellH} width={cellW} height={cellH} fill={c.fill ?? "#fff"} stroke="#c9d3df" strokeWidth={0.5} />
              <text x={1 + i * cellW + cellW / 2} y={1 + (r + 1) * cellH + 10.5} fontSize={6.5} textAnchor="middle" fill="#455a64">
                {sample(r, i)}
              </text>
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}

export function WelcomeModal() {
  const close = () => useStore.getState().setDialog(null);
  const [choice, setChoice] = React.useState<{ type: "kind"; kind: TableKind } | { type: "sample"; id: SampleId }>({ type: "kind", kind: "xy" });
  const [reps, setReps] = React.useState(3);
  const [entry, setEntry] = React.useState<EntryMode>("replicates");
  const hasProject = useStore((s) => s.project.tables.length > 0);

  const create = async () => {
    if (choice.type === "sample") {
      await loadProject(buildSample(choice.id));
      return;
    }
    const k = choice.kind;
    const t = newTable(k, { replicates: reps, entryMode: entry, name: nextTableName(useStore.getState().project.tables.map((x) => x.name)) });
    addTable(t, true);
    close();
  };

  const kinds: TableKind[] = ["xy", "column", "grouped", "contingency", "survival", "nested", "multivar"];
  return (
    <Modal
      title="Welcome to Finch"
      onClose={close}
      width={860}
      footer={
        <>
          <button className="btn mr-auto flex items-center gap-1.5" onClick={() => openProject()}>
            <FolderOpen size={14} /> Open a project file…
          </button>
          {hasProject && (
            <button className="btn" onClick={close}>
              Cancel
            </button>
          )}
          <button className="btn btn-primary" onClick={create}>
            {choice.type === "sample" ? "Open tutorial data" : "Create"}
          </button>
        </>
      }
    >
      <div className="flex" style={{ minHeight: 440 }}>
        <div className="w-64 shrink-0 border-r border-sp-border bg-[#f3f6fa] py-2">
          <div className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[#5b6b7d]">New table &amp; graph</div>
          {kinds.map((k) => (
            <button
              key={k}
              className={`flex w-full items-center gap-2 px-4 py-1.5 text-left text-[13px] ${choice.type === "kind" && choice.kind === k ? "bg-sp-select font-medium text-[#0b3d75]" : "hover:bg-[#e3eaf3]"}`}
              onClick={() => setChoice({ type: "kind", kind: k })}
              onDoubleClick={create}
            >
              <TableIcon kind={k} size={16} /> {TABLE_KIND_LABEL[k]}
            </button>
          ))}
          <div className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-[#5b6b7d]">Tutorial data sets</div>
          {SAMPLES.map((s) => (
            <button
              key={s.id}
              className={`flex w-full items-center gap-2 px-4 py-1.5 text-left text-[12.5px] ${choice.type === "sample" && choice.id === s.id ? "bg-sp-select font-medium text-[#0b3d75]" : "hover:bg-[#e3eaf3]"}`}
              title={s.description}
              onClick={() => setChoice({ type: "sample", id: s.id })}
              onDoubleClick={() => loadProject(buildSample(s.id))}
            >
              <FlaskConical size={14} className="shrink-0 text-[#8a5a00]" /> {s.title}
            </button>
          ))}
        </div>
        <div className="flex-1 p-6">
          {choice.type === "kind" ? (
            <>
              <div className="mb-1 flex items-center gap-2 text-lg font-semibold text-[#1d3557]">
                <TableIcon kind={choice.kind} size={20} /> {KIND_INFO[choice.kind].title} table
              </div>
              <p className="mb-2 text-[13px] text-[#37474f]">{KIND_INFO[choice.kind].text}</p>
              <p className="mb-4 text-[12px] italic text-[#607d8b]">Use for: {KIND_INFO[choice.kind].examples}</p>
              <Diagram kind={choice.kind} reps={entry === "replicates" ? reps : 3} />
              {choice.kind === "nested" && (
                <div className="mt-5 max-w-sm rounded border border-sp-border bg-[#f8fafc] p-3">
                  <div className="mb-2 text-[12px] font-semibold text-[#23405f]">Options</div>
                  <label className="my-1.5 flex items-center gap-2 text-[12px]">
                    <NumberInput value={reps} onChange={(v) => setReps(Math.max(1, Math.min(20, Math.round(v))))} min={1} max={20} width={52} />
                    subcolumns (subjects) per group; technical replicates go down the rows
                  </label>
                </div>
              )}
              {(choice.kind === "xy" || choice.kind === "grouped" || choice.kind === "column") && (
                <div className="mt-5 max-w-sm rounded border border-sp-border bg-[#f8fafc] p-3">
                  <div className="mb-2 text-[12px] font-semibold text-[#23405f]">Options</div>
                  {choice.kind !== "column" && (
                    <label className="my-1.5 flex items-center gap-2 text-[12px]">
                      <input type="radio" checked={entry === "replicates"} onChange={() => setEntry("replicates")} />
                      Enter
                      <NumberInput value={reps} onChange={(v) => setReps(Math.max(1, Math.min(20, Math.round(v))))} min={1} max={20} width={52} />
                      replicate values in side-by-side subcolumns
                    </label>
                  )}
                  {choice.kind === "column" && (
                    <label className="my-1.5 flex items-center gap-2 text-[12px]">
                      <input type="radio" checked={entry === "replicates"} onChange={() => setEntry("replicates")} /> Enter replicate values, stacked into columns
                    </label>
                  )}
                  <label className="my-1.5 flex items-center gap-2 text-[12px]">
                    <input type="radio" checked={entry !== "replicates"} onChange={() => setEntry("meanSdN")} /> Enter and plot error values already calculated:
                    <Select
                      value={entry === "meanSemN" ? "meanSemN" : "meanSdN"}
                      onChange={(v) => setEntry(v as EntryMode)}
                      options={[
                        { value: "meanSdN", label: "Mean, SD, N" },
                        { value: "meanSemN", label: "Mean, SEM, N" },
                      ]}
                    />
                  </label>
                </div>
              )}
              <div className="mt-5 max-w-md rounded border border-sp-border bg-[#f8fafc] p-3">
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-[#23405f]">
                  <FileSpreadsheet size={14} /> Prefer to fill in data in Excel, Numbers or Google Sheets?
                </div>
                <div className="mb-2 text-[11.5px] leading-snug text-[#607d8b]">
                  Download a blank CSV template with the headings already in place, fill it in, then create the table from it. Add or rename columns and rows freely; anything left empty is ignored. The table stays linked to the file and updates whenever you save it.
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button className="btn flex items-center gap-1" onClick={() => downloadTemplate(choice.kind, { replicates: reps, entryMode: entry })}>
                    <Download size={13} /> Download blank template
                  </button>
                  <button className="btn flex items-center gap-1" onClick={() => newTableFromFile(choice.kind)}>
                    <Link2 size={13} /> Create from a filled template…
                  </button>
                </div>
              </div>
            </>
          ) : (
            <SamplePreview id={choice.id} />
          )}
          <RecentProjects />
        </div>
      </div>
    </Modal>
  );
}

/** How many recent projects the welcome window lists (the rest are under File ▸ Open Recent). */
export const WELCOME_RECENT_MAX = 5;

/** A recent project as the welcome window shows it: the name without its extension, and its folder ("~" for the home folder). */
export function recentDisplay(path: string): { name: string; folder: string } {
  const parts = path.split("/");
  const file = parts.pop() || path;
  const name = file.replace(/\.(finch|statplot)$/i, "") || file;
  const folder = parts.join("/").replace(/^\/Users\/[^/]+(?=\/|$)/, "~") || "/";
  return { name, folder };
}

/** Projects opened or saved recently, one click to reopen (shown only when there are some). */
function RecentProjects() {
  const [list, setList] = React.useState(() => recentProjects().slice(0, WELCOME_RECENT_MAX));
  if (!list.length) return null;
  const open = async (path: string) => {
    await openRecent(path);
    // a file that has gone missing drops out of the list
    setList(recentProjects().slice(0, WELCOME_RECENT_MAX));
  };
  return (
    <div className="mt-5 max-w-md rounded border border-sp-border bg-[#f8fafc] p-3">
      <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[#23405f]">
        <Clock size={14} /> Recent projects
      </div>
      <div className="-mx-1">
        {list.map((path) => {
          const { name, folder } = recentDisplay(path);
          return (
            <button key={path} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-[#e3eaf3]" title={path} onClick={() => void open(path)}>
              <FileText size={15} className="shrink-0 text-sp-blue" />
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[#1d2733]">{name}</span>
              <span className="min-w-0 max-w-[55%] shrink truncate text-[11px] text-[#7a8796]">{folder}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SamplePreview({ id }: { id: SampleId }) {
  const s = SAMPLES.find((x) => x.id === id)!;
  const p = React.useMemo(() => buildSample(id), [id]);
  return (
    <div>
      <div className="mb-1 text-lg font-semibold text-[#1d3557]">{s.title}</div>
      <p className="mb-4 text-[13px] text-[#37474f]">{s.description}</p>
      <div className="text-[12px] text-[#455a64]">
        <div>
          <b>Data table:</b> {p.tables[0].name} ({TABLE_KIND_LABEL[p.tables[0].kind]})
        </div>
        <div>
          <b>Analysis:</b> {p.analyses.map((a) => a.name).join(", ")}
        </div>
        <div>
          <b>Graph:</b> {p.graphs.map((g) => g.name).join(", ")}
        </div>
        <div className="mt-3 italic text-[#607d8b]">{p.infos[0]?.protocol}</div>
      </div>
    </div>
  );
}

/** Default name for a new table: "Table 1", "Table 2"…, skipping names already in use. */
export function nextTableName(existing: string[]): string {
  const used = new Set(existing);
  let n = existing.length + 1;
  while (used.has(`Table ${n}`)) n++;
  return `Table ${n}`;
}
