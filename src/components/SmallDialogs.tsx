import React from "react";
import { useStore, findTable } from "../store/project";
import type { DataTable, DerivedStep, TableKind } from "../types";
import { applySteps, newDerivedTable } from "../lib/derived";
import { uid } from "../lib/ids";
import { Field, Modal, NumberInput, Select } from "./common";
import { TRANSFORM_LABELS, type TransformKind } from "../lib/tableData";
import { addTable, notify } from "../lib/actions";
import { letter, TABLE_KIND_LABEL } from "../lib/factory";
import { rowsToTable } from "../lib/io";

/** Steps from a table to a calculated one: normalize, subtract a baseline, log… Linked tables recalculate when the data change. */
export function TransformDialog({ tableId }: { tableId: string }) {
  const project = useStore((s) => s.project);
  const opened = findTable(project, tableId);
  const editing = opened?.derived ? opened : undefined;
  const source = editing ? findTable(project, editing.derived!.sourceId) : opened;
  const close = () => useStore.getState().setDialog(null);
  const [steps, setSteps] = React.useState<DerivedStep[]>(() => (editing ? structuredClone(editing.derived!.steps) : [{ kind: "normalizeMinMax" }]));
  const [linked, setLinked] = React.useState(true);
  const [adding, setAdding] = React.useState<TransformKind>("log10y");
  if (!opened) return null;
  if (!source)
    return (
      <Modal title="Calculation steps" onClose={close} width={480} footer={<button className="btn" onClick={close}>Close</button>}>
        <p className="p-5 text-[12.5px]">The table “{opened.name}” was calculated from has been deleted, so its steps can't be changed. Use “Make independent” above the table to keep the values as ordinary data.</p>
      </Modal>
    );
  const kinds = (Object.keys(TRANSFORM_LABELS) as TransformKind[]).filter((k) => k !== "log10x" || source.kind === "xy");
  let preview: DataTable | null = null;
  let problem: string | null = null;
  try {
    preview = applySteps(source, steps);
  } catch (e) {
    problem = (e as Error).message;
  }
  const set = (i: number, patch: Partial<DerivedStep>) => setSteps(steps.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const next = steps.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setSteps(next);
  };
  const finish = () => {
    try {
      if (editing) {
        useStore.getState().apply((d) => {
          const t = d.tables.find((x) => x.id === editing.id);
          if (t?.derived) t.derived.steps = structuredClone(steps);
        });
        notify(`Updated the steps of “${editing.name}”.`);
      } else if (linked) addTable(newDerivedTable(source, steps), true);
      else {
        const t = applySteps(source, steps);
        addTable({ ...t, id: uid("tbl"), name: `${source.name} (transformed)`, datasets: t.datasets.map((d) => ({ ...d, id: uid("ds") })) }, true);
      }
      close();
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const previewRows = Math.min(5, source.nRows);
  const shown = (t: DataTable, r: number) => {
    const v = t.datasets[0]?.values[0]?.[r];
    return v == null ? "" : Number(v.toPrecision(5)).toString();
  };
  return (
    <Modal
      title={editing ? `Calculation steps of “${editing.name}”` : "Transform, normalize or subtract a baseline"}
      onClose={close}
      width={760}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!!problem} onClick={finish}>
            {editing ? "Update" : "Create table"}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_190px] gap-4 p-5 text-[12.5px]">
        <div>
          <p className="mb-3 text-[#546e7a]">
            {editing ? "Values are worked out from " : "A new table is worked out from "}
            <b>{source.name}</b> by these steps, in order. The original data are never changed.
          </p>
          <ol className="space-y-1.5" aria-label="Steps">
            {steps.map((s, i) => (
              <li key={i} className="rounded border border-sp-border bg-white px-2 py-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="w-4 text-[#7a8796]">{i + 1}.</span>
                  <Select label={`Step ${i + 1}`} value={s.kind} onChange={(k: TransformKind) => set(i, { kind: k })} options={kinds.map((k) => ({ value: k, label: TRANSFORM_LABELS[k] }))} width={310} />
                  <span className="ml-auto flex gap-0.5">
                    <button className="btn h-[22px] !px-1.5" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      ↑
                    </button>
                    <button className="btn h-[22px] !px-1.5" aria-label="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                      ↓
                    </button>
                    <button className="btn h-[22px] !px-1.5" aria-label="Remove step" onClick={() => setSteps(steps.filter((_, k) => k !== i))}>
                      ✕
                    </button>
                  </span>
                </div>
                {(s.kind === "normalizeControl" || s.kind === "baselineDataset") && (
                  <div className="mt-1 pl-5">
                    <Field label="Control data set">
                      <Select label={`Step ${i + 1}: control data set`} value={s.control ?? 0} onChange={(c: number) => set(i, { control: c })} options={source.datasets.map((d, k) => ({ value: k, label: `${letter(k)}: ${d.title}` }))} width={200} />
                    </Field>
                  </div>
                )}
                {s.kind === "multiply" && (
                  <div className="mt-1 pl-5">
                    <Field label="Multiply by">
                      <NumberInput value={s.factor ?? 1} onChange={(f) => set(i, { factor: f })} step={0.1} width={100} />
                    </Field>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-2 flex items-center gap-1.5">
            <Select label="Step to add" value={adding} onChange={setAdding} options={kinds.map((k) => ({ value: k, label: TRANSFORM_LABELS[k] }))} width={310} />
            <button className="btn" onClick={() => setSteps([...steps, { kind: adding }])}>
              Add step
            </button>
          </div>
          {!editing && (
            <label className="mt-3 flex items-start gap-2">
              <input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} className="mt-0.5" />
              <span>
                Keep it linked to <b>{source.name}</b>
                <span className="block text-[11.5px] text-[#7a8796]">The new table updates when you edit or add data, and you can change the steps later. Untick for a one-off copy you can edit.</span>
              </span>
            </label>
          )}
          {problem && <div className="mt-2 rounded bg-[#fdecea] px-2 py-1 text-[11.5px] text-[#b71c1c]">{problem}</div>}
        </div>
        <div>
          <div className="insp-title">Preview: {source.datasets[0]?.title}</div>
          <table className="res-table w-full text-[11.5px]">
            <thead>
              <tr>
                <th>Before</th>
                <th>After</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: previewRows }, (_, r) => (
                <tr key={r}>
                  <td className="text-right tabular-nums">{shown(source, r)}</td>
                  <td className="text-right tabular-nums">{preview ? shown(preview, r) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}

export function ImportDialog({ rows, fileName }: { rows: string[][]; fileName: string }) {
  const close = () => useStore.getState().setDialog(null);
  const firstColNumeric = rows.slice(1).every((r) => r[0] === undefined || r[0] === "" || Number.isFinite(Number(r[0])));
  const [kind, setKind] = React.useState<TableKind>(firstColNumeric && (rows[0]?.length ?? 0) > 1 ? "xy" : "column");
  const [reps, setReps] = React.useState(1);
  const preview = rows.slice(0, 8);
  const hint: Record<TableKind, string> = {
    xy: "First column = X; remaining columns = Y (grouped into data sets of N replicates).",
    column: "Each column becomes a group; the first row supplies titles when it contains text.",
    grouped: "First column = row titles; remaining columns = groups × replicates.",
    contingency: "First column = outcome titles; remaining columns = group counts.",
    survival: "First column = time; remaining columns = 1 (event) / 0 (censored) per group.",
    multivar: "Each column is a variable (first row = variable names); each row is one subject / observation.",
    nested: "Each column is a subject; consecutive groups of N columns form the groups. Rows are technical replicates.",
  };
  return (
    <Modal
      title={`Import “${fileName}”`}
      onClose={close}
      width={700}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              addTable(rowsToTable(rows, kind, fileName, reps), true);
              close();
            }}
          >
            Import
          </button>
        </>
      }
    >
      <div className="p-5 text-[12.5px]">
        <Field label="Create a table of type">
          <Select value={kind} onChange={setKind} options={(Object.keys(TABLE_KIND_LABEL) as TableKind[]).map((k) => ({ value: k, label: TABLE_KIND_LABEL[k] }))} width={180} />
        </Field>
        {(kind === "xy" || kind === "grouped" || kind === "nested") && (
          <Field label={kind === "nested" ? "Subcolumns (subjects) per group" : "Replicates per data set (N)"}>
            <NumberInput value={reps} onChange={(v) => setReps(Math.max(1, Math.round(v)))} min={1} max={50} />
          </Field>
        )}
        <p className="my-2 text-[#607d8b]">{hint[kind]}</p>
        <div className="max-h-64 overflow-auto rounded border border-sp-border">
          <table className="res-table w-full">
            <tbody>
              {preview.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={i === 0 ? "font-semibold" : ""}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-1 text-[11px] text-[#7a8796]">
          {rows.length} rows × {Math.max(...rows.map((r) => r.length))} columns
        </div>
      </div>
    </Modal>
  );
}
