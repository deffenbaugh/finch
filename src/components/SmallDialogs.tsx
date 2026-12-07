import React from "react";
import { useStore, findTable } from "../store/project";
import type { TableKind } from "../types";
import { Field, Modal, NumberInput, Select } from "./common";
import { TRANSFORM_LABELS, transformTable, type TransformKind } from "../lib/tableData";
import { addTable, notify } from "../lib/actions";
import { letter, TABLE_KIND_LABEL } from "../lib/factory";
import { rowsToTable } from "../lib/io";

export function TransformDialog({ tableId }: { tableId: string }) {
  const t = findTable(useStore.getState().project, tableId);
  const close = () => useStore.getState().setDialog(null);
  const [kind, setKind] = React.useState<TransformKind>("normalizeMinMax");
  const [control, setControl] = React.useState(0);
  if (!t) return null;
  const options = (Object.keys(TRANSFORM_LABELS) as TransformKind[]).filter((k) => k !== "log10x" || t.kind === "xy");
  const needsControl = kind === "normalizeControl" || kind === "baselineDataset";
  return (
    <Modal
      title="Transform, Normalize or Subtract Baseline"
      onClose={close}
      width={560}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              try {
                addTable(transformTable(t, kind, control), true);
                close();
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            Create transformed table
          </button>
        </>
      }
    >
      <div className="p-5 text-[12.5px]">
        <p className="mb-3 text-[#546e7a]">
          A new data table (with its own graph) is created from <b>{t.name}</b>. The original data are not changed.
        </p>
        {options.map((k) => (
          <label key={k} className="my-1.5 flex items-center gap-2">
            <input type="radio" checked={kind === k} onChange={() => setKind(k)} />
            {TRANSFORM_LABELS[k]}
          </label>
        ))}
        {needsControl && (
          <div className="mt-3">
            <Field label="Control / baseline data set">
              <Select value={control} onChange={setControl} options={t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }))} width={220} />
            </Field>
          </div>
        )}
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
