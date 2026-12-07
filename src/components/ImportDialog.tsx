import React from "react";
import type { TableKind } from "../types";
import { Field, Modal, NumberInput, Select, TextInput } from "./common";
import { TABLE_KIND_LABEL } from "../lib/factory";
import { addTable, notify } from "../lib/actions";
import {
  DELIMITER_LABELS,
  ENCODING_LABELS,
  guessChoices,
  isExcelName,
  parseRange,
  previewImport,
  readWorkbook,
  sheetRows,
  textRows,
  workbookSheets,
  type DelimiterChoice,
  type ImportChoices,
  type TextEncoding,
  type ThousandsChoice,
} from "../lib/importer";

const PREVIEW_ROWS = 50;

const KIND_HINT: Record<TableKind, string> = {
  xy: "First column = X; the other columns = Y (grouped into data sets of N replicates).",
  column: "Each column becomes a group; the heading row gives the titles.",
  grouped: "First column = row titles; the other columns = groups × replicates.",
  contingency: "First column = outcome titles; the other columns = counts per group.",
  survival: "First column = time; the other columns = 1 (event) / 0 (censored) per group.",
  multivar: "Each column is a variable; each row is one subject or observation.",
  nested: "Each column is a subject; consecutive groups of N columns form the groups.",
};

/** Import preview: choose how the file is read, see what will be imported, then create the table. */
export function ImportPreviewDialog({ file, onClose }: { file: { name: string; bytes: Uint8Array }; onClose: () => void }) {
  const excel = isExcelName(file.name);
  const baseName = file.name.replace(/\.[^.]+$/, "");
  const wb = React.useMemo(() => {
    if (!excel) return null;
    try {
      return readWorkbook(file.bytes);
    } catch {
      return null;
    }
  }, [file, excel]);
  const sheets = React.useMemo(() => (wb ? workbookSheets(wb) : []), [wb]);
  const [encoding, setEncoding] = React.useState<TextEncoding>("auto");
  const [delimiter, setDelimiter] = React.useState<DelimiterChoice>("auto");
  const [sheet, setSheet] = React.useState(sheets[0] ?? "");
  const [range, setRange] = React.useState("");
  const raw = React.useMemo(() => {
    if (wb) return { rows: sheetRows(wb, sheet, parseRange(range) ? range : undefined), delimiter: "," };
    return textRows(file.bytes, { encoding, delimiter });
  }, [wb, sheet, range, file, encoding, delimiter]);
  const guess = React.useMemo(() => guessChoices(raw.rows, raw.delimiter), [raw]);
  const [decimal, setDecimal] = React.useState<"." | ",">(guess.decimal);
  const [thousands, setThousands] = React.useState<ThousandsChoice>(guess.thousands);
  const [headerRow, setHeaderRow] = React.useState(guess.headerRow);
  // a new delimiter / encoding / sheet changes what the first rows look like: guess again
  React.useEffect(() => {
    setDecimal(guess.decimal);
    setThousands(guess.thousands);
    setHeaderRow(guess.headerRow);
  }, [guess]);
  const firstColNumeric = raw.rows.slice(1, 30).every((r) => r[0] === undefined || r[0].trim() === "" || Number.isFinite(Number(r[0])));
  const [kind, setKind] = React.useState<TableKind>(firstColNumeric && (raw.rows[0]?.length ?? 0) > 1 ? "xy" : "column");
  const [reps, setReps] = React.useState(1);
  const [name, setName] = React.useState(baseName);
  const choices: ImportChoices = { encoding, delimiter, decimal, thousands, headerRow, sheet, range };
  const preview = React.useMemo(() => {
    try {
      return previewImport(raw.rows, choices, kind, name || baseName, reps);
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [raw, decimal, thousands, headerRow, kind, name, reps]); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = !("error" in preview) && raw.rows.length > 0;
  const ncol = Math.max(0, ...raw.rows.map((r) => r.length));
  const shown = "rows" in preview ? preview.rows.slice(0, PREVIEW_ROWS) : [];
  const blanks = "blanks" in preview ? preview.blanks : new Set<string>();
  const ignored = "result" in preview ? preview.result.ignored : { count: 0 };
  const rangeBad = !!range.trim() && !parseRange(range);

  const doImport = () => {
    if (!("result" in preview)) return;
    addTable(preview.result.table, true);
    if (preview.result.note) notify(`Imported “${preview.result.table.name}”: ${preview.result.note}`);
    onClose();
  };

  return (
    <Modal
      title={`Import “${file.name}”`}
      onClose={onClose}
      width={900}
      footer={
        <>
          <span className="mr-auto self-center text-[11.5px] text-[#7a8796]">
            {raw.rows.length} rows × {ncol} columns{headerRow > 0 ? ` · headings from row ${headerRow}` : " · no heading row"}
          </span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!ok} onClick={doImport}>
            Import
          </button>
        </>
      }
    >
      <div className="grid grid-cols-[300px_1fr] gap-4 p-4 text-[12.5px]">
        <div className="space-y-0.5">
          <div className="insp-title">Reading the file</div>
          {excel ? (
            <>
              <Field label="Sheet">
                <Select value={sheet} onChange={setSheet} options={sheets.map((s) => ({ value: s, label: s }))} width={160} />
              </Field>
              <Field label="Cell range">
                <TextInput value={range} onChange={setRange} placeholder="whole sheet (e.g. B2:F40)" width={160} />
              </Field>
              {rangeBad && <div className="text-[11px] text-[#c62828]">Write the range like B2:F40.</div>}
            </>
          ) : (
            <>
              <Field label="Text encoding">
                <Select value={encoding} onChange={setEncoding} options={(Object.keys(ENCODING_LABELS) as TextEncoding[]).map((k) => ({ value: k, label: ENCODING_LABELS[k] }))} width={160} />
              </Field>
              <Field label="Values separated by">
                <Select value={delimiter} onChange={setDelimiter} options={(Object.keys(DELIMITER_LABELS) as DelimiterChoice[]).map((k) => ({ value: k, label: DELIMITER_LABELS[k] }))} width={160} />
              </Field>
            </>
          )}
          <Field label="Decimal separator">
            <Select value={decimal} onChange={setDecimal} options={[{ value: ".", label: "Dot (1.5)" }, { value: ",", label: "Comma (1,5)" }]} width={160} />
          </Field>
          <Field label="Thousands separator">
            <Select
              value={thousands}
              onChange={setThousands}
              options={[
                { value: "none", label: "None" },
                { value: ",", label: "Comma (1,234)" },
                { value: ".", label: "Dot (1.234)" },
                { value: " ", label: "Space (1 234)" },
                { value: "'", label: "Apostrophe (1'234)" },
              ]}
              width={160}
            />
          </Field>
          <Field label="Headings in row">
            <Select value={headerRow} onChange={setHeaderRow} options={[{ value: 0, label: "None (all rows are data)" }, ...Array.from({ length: Math.min(20, raw.rows.length) }, (_, i) => ({ value: i + 1, label: `Row ${i + 1}` }))]} width={160} />
          </Field>
          <div className="insp-title pt-2">New table</div>
          <Field label="Name">
            <TextInput value={name} onChange={setName} width={160} />
          </Field>
          <Field label="Table type">
            <Select value={kind} onChange={setKind} options={(Object.keys(TABLE_KIND_LABEL) as TableKind[]).map((k) => ({ value: k, label: TABLE_KIND_LABEL[k] }))} width={160} />
          </Field>
          {(kind === "xy" || kind === "grouped" || kind === "nested") && (
            <Field label={kind === "nested" ? "Subjects per group" : "Replicates per data set"}>
              <NumberInput value={reps} onChange={(v) => setReps(Math.max(1, Math.min(50, Math.round(v))))} min={1} max={50} />
            </Field>
          )}
          <p className="pt-1 text-[11.5px] text-[#607d8b]">{KIND_HINT[kind]}</p>
        </div>
        <div className="min-w-0">
          <div className={`mb-1.5 rounded px-2 py-1 text-[11.5px] ${"error" in preview ? "bg-[#fdecea] text-[#b71c1c]" : ignored.count ? "bg-[#fff8e1] text-[#7a5a00]" : "bg-[#eef5fd] text-[#23405f]"}`}>
            {"error" in preview
              ? preview.error
              : ignored.count
                ? `${ignored.count} cell${ignored.count === 1 ? "" : "s"} (highlighted) hold text where a number belongs and will be left blank, e.g. ${ignored.example}. Check the separators above.`
                : "Every value can be read."}
          </div>
          <div className="max-h-[440px] overflow-auto rounded border border-sp-border">
            <table className="res-table w-full text-[11.5px]" aria-label="Import preview">
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i}>
                    <td className="bg-[#eef2f7] text-right text-[10px] text-[#7a8796]">{i + Math.max(1, headerRow)}</td>
                    {Array.from({ length: ncol }, (_, j) => {
                      const blank = blanks.has(`${i}:${j}`);
                      return (
                        <td key={j} className={i === 0 && headerRow > 0 ? "bg-[#dfe7f1] font-semibold" : ""} style={blank ? { background: "#ffe0b2", color: "#8a4b00" } : undefined} title={blank ? "Not a number: will be left blank" : undefined}>
                          {r[j] ?? ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {("rows" in preview ? preview.rows.length : 0) > PREVIEW_ROWS && <div className="mt-1 text-[11px] text-[#7a8796]">Showing the first {PREVIEW_ROWS} rows.</div>}
        </div>
      </div>
    </Modal>
  );
}
