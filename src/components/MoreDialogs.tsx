import React from "react";
import { FileText } from "lucide-react";
import { useStore, findTable } from "../store/project";
import { Field, isComposingKey, Modal, NumberInput, Select } from "./common";
import { clearRecent, notify, openRecent, recentProjects } from "../lib/actions";
import { exKey, normalizeShape } from "../lib/tableData";
import { letter, subcolumnCount } from "../lib/factory";

export function RecentDialog() {
  const close = () => useStore.getState().setDialog(null);
  const [list, setList] = React.useState(recentProjects);
  return (
    <Modal title="Open Recent" onClose={close} width={560} footer={
      <>
        <button className="btn mr-auto" disabled={!list.length} onClick={() => (clearRecent(), setList([]))}>
          Clear list
        </button>
        <button className="btn" onClick={close}>
          Cancel
        </button>
      </>
    }>
      <div className="p-2">
        {!list.length && <div className="p-6 text-center text-[12.5px] text-[#7a8796]">No recent projects yet. Projects you open or save appear here.</div>}
        {list.map((p) => (
          <button
            key={p}
            className="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left hover:bg-[#e3eaf3]"
            onClick={() => {
              close();
              openRecent(p);
            }}
          >
            <FileText size={16} className="shrink-0 text-sp-blue" />
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-medium">{p.split("/").pop()}</div>
              <div className="truncate text-[10.5px] text-[#7a8796]">{p}</div>
            </div>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function PromptDialog({ title, label, value, onOk }: { title: string; label: string; value: string; onOk: (v: string) => void }) {
  const close = () => useStore.getState().setDialog(null);
  const [text, setText] = React.useState(value);
  const ok = () => {
    close();
    onOk(text);
  };
  return (
    <Modal title={title} onClose={close} width={420} footer={
      <>
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn btn-primary" onClick={ok}>
          OK
        </button>
      </>
    }>
      <div className="p-4">
        <div className="mb-1 text-[12px] text-[#3b4a5c]">{label}</div>
        <input autoFocus className="insp-input h-[26px] w-full text-[13px]" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !isComposingKey(e) && ok()} />
      </div>
    </Modal>
  );
}

/** Data ▸ Fill with Series: fill a column with an arithmetic or geometric series. */
export function SeriesDialog({ tableId }: { tableId: string }) {
  const project = useStore((s) => s.project);
  const apply = useStore((s) => s.apply);
  const t = findTable(project, tableId);
  const close = () => useStore.getState().setDialog(null);
  const hasX = t?.kind === "xy" || t?.kind === "survival";
  const targets: Array<{ value: string; label: string }> = [];
  if (hasX) targets.push({ value: "x", label: `X: ${t!.xTitle}` });
  targets.push({ value: "title", label: "Row titles" });
  t?.datasets.forEach((d, i) => {
    for (let s = 0; s < (t ? subcolumnCount(t) : 1); s++) targets.push({ value: `${i}:${s}`, label: `${letter(i)}${subcolumnCount(t!) > 1 ? `:Y${s + 1}` : ""} — ${d.title}` });
  });
  const [target, setTarget] = React.useState(targets[0]?.value ?? "title");
  const [startRow, setStartRow] = React.useState(1);
  const [count, setCount] = React.useState(10);
  const [first, setFirst] = React.useState(hasX ? -10 : 1);
  const [step, setStep] = React.useState(1);
  const [mode, setMode] = React.useState<"add" | "multiply">("add");
  const [prefix, setPrefix] = React.useState("");
  if (!t) return null;
  const values = Array.from({ length: Math.max(1, Math.min(10000, count)) }, (_, i) => (mode === "add" ? first + step * i : first * Math.pow(step, i)));
  const ok = () => {
    apply((d) => {
      const tt = d.tables.find((x) => x.id === tableId)!;
      const r0 = Math.max(0, startRow - 1);
      tt.nRows = Math.max(tt.nRows, r0 + values.length);
      normalizeShape(tt);
      values.forEach((v, i) => {
        const r = r0 + i;
        const val = Number(v.toPrecision(12));
        if (target === "x") tt.x[r] = val;
        else if (target === "title") tt.rowTitles[r] = `${prefix}${val}`;
        else {
          const [ds, sub] = target.split(":").map(Number);
          tt.datasets[ds].values[sub][r] = val;
        }
        // a typed value replaces a formula (otherwise recalculation would overwrite the series)
        if (target !== "title" && tt.formulas) delete tt.formulas[seriesCellKey(target, r)];
      });
      normalizeShape(tt);
    });
    notify(`Created a series of ${values.length} values`);
    close();
  };
  return (
    <Modal title="Create Series" onClose={close} width={440} footer={
      <>
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn btn-primary" onClick={ok}>
          OK
        </button>
      </>
    }>
      <div className="p-4">
        <Field label="Column">
          <Select value={target} onChange={setTarget} options={targets} width={220} />
        </Field>
        <Field label="Start in row">
          <NumberInput value={startRow} onChange={(v) => setStartRow(Math.max(1, Math.round(v)))} />
        </Field>
        <Field label="Number of rows">
          <NumberInput value={count} onChange={(v) => setCount(Math.max(1, Math.round(v)))} />
        </Field>
        <Field label="First value">
          <NumberInput value={first} onChange={setFirst} step={0.1} />
        </Field>
        <Field label="Series type">
          <Select
            value={mode}
            onChange={setMode}
            options={[
              { value: "add", label: "Add a constant (X, X+k, X+2k…)" },
              { value: "multiply", label: "Multiply (dilution series)" },
            ]}
            width={220}
          />
        </Field>
        <Field label={mode === "add" ? "Increment" : "Multiply by"}>
          <NumberInput value={step} onChange={setStep} step={0.1} />
        </Field>
        {target === "title" && (
          <Field label="Title prefix">
            <input className="insp-input w-[120px]" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="e.g. Day " />
          </Field>
        )}
        <div className="mt-2 truncate text-[11px] text-[#7a8796]">
          Preview: {values.slice(0, 6).map((v) => Number(v.toPrecision(6))).join(", ")}
          {values.length > 6 ? ", …" : ""}
        </div>
      </div>
    </Modal>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ["⌘N / ⌘O / ⌘S / ⇧⌘S", "New, open, save, save as"],
  ["⇧⌘O", "Open recent"],
  ["⇧⌘I", "Import CSV / Excel"],
  ["⌘Z / ⇧⌘Z", "Undo / redo"],
  ["⌘C / ⌘V / ⇧⌘V", "Copy, paste, paste transposed (data tables)"],
  ["⌘E", "Exclude / include the selected values"],
  ["⌘D", "Duplicate the current sheet"],
  ["⇧⌘T / ⇧⌘G / ⇧⌘L", "New data table, graph, layout"],
  ["⇧⌘A", "Analyze"],
  ["⇧⌘R", "Nonlinear regression (curve fit)"],
  ["⇧⌘F", "Format graph"],
  ["⌥⌘X", "Add text to the graph"],
  ["⌘] / ⌘[", "Larger / smaller graph text"],
  ["⌘= / ⌘- / ⌘0", "Zoom in, out, actual size"],
  ["⌥⌘↑ / ⌥⌘↓", "Previous / next sheet"],
  ["⌥⌘1 / ⌥⌘T / ⌥⌘I", "Toggle navigator, toolbar, inspector"],
  ["Click", "Format any graph element (points, bars, lines, axes, legend, brackets, text)"],
  ["Delete", "Remove the selected bracket, text or layout panel"],
  ["Arrow keys", "Nudge selected layout panels (⇧ for 10 pt)"],
];

export function ShortcutsDialog() {
  const close = () => useStore.getState().setDialog(null);
  return (
    <Modal title="Keyboard Shortcuts" onClose={close} width={560}>
      <table className="res-table m-4 w-[calc(100%-32px)]">
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k}>
              <td className="font-mono text-[11.5px]">{k}</td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

/** Formula / exclusion key ("ds:sub:row", ds = -1 for X) of a cell the Series dialog writes. */
export function seriesCellKey(target: string, row: number): string {
  if (target === "x") return exKey(-1, 0, row);
  const [ds, sub] = target.split(":").map(Number);
  return exKey(ds, sub, row);
}
