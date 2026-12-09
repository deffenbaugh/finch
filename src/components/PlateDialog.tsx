import React from "react";
import { Check, Field, Modal, NumberInput, Select, TextInput } from "./common";
import { addTable, notify } from "../lib/actions";
import { openFile, rowsToCsv, saveFile } from "../lib/io";
import { isExcelName, readWorkbook, sheetRows, textRows, workbookSheets } from "../lib/importer";
import { dilutionSeries, findPlates, mapFromGrid, mapGroups, mapToRows, plateToTable, plateValues, rowLetter, wellName, type PlateGrid, type PlateMap, type PlateTableOptions } from "../lib/plate";

const SAVED_KEY = "finch.plateMaps";
const LAST_KEY = "finch.plateMap.last";
const HUES = ["#1f77b4", "#d62728", "#2ca02c", "#9467bd", "#ff7f0e", "#17becf", "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22"];

function loadSaved(): Record<string, PlateMap> {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function readPlates(file: { name: string; bytes: Uint8Array }): PlateGrid[] {
  if (isExcelName(file.name)) {
    const wb = readWorkbook(file.bytes);
    return workbookSheets(wb).flatMap((s) => findPlates(sheetRows(wb, s)).map((p) => (workbookSheets(wb).length > 1 ? { ...p, label: `${s}: ${p.label}` } : p)));
  }
  return findPlates(textRows(file.bytes, { encoding: "auto", delimiter: "auto" }).rows);
}

const fmtCell = (v: number | null) => (v == null ? "" : Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toPrecision(3) : String(Number(v.toPrecision(4))));

/** Plate-reader import: pick the plates, draw the plate map (groups, X values, blanks), and build a table. */
export function PlateImportDialog({ file, onClose }: { file: { name: string; bytes: Uint8Array }; onClose: () => void }) {
  const plates = React.useMemo(() => {
    try {
      return readPlates(file);
    } catch {
      return [];
    }
  }, [file]);
  const values = React.useMemo(() => plates.map((p) => plateValues(p)), [plates]);
  const first = plates[0];
  const nRows = first?.nRows ?? 8;
  const nCols = first?.nCols ?? 12;
  const [use, setUse] = React.useState<boolean[]>(() => plates.map((_, i) => i === 0));
  const [shown, setShown] = React.useState(0);
  const [map, setMap] = React.useState<PlateMap>(() => {
    try {
      const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as PlateMap | null;
      if (last && last.nRows === nRows && last.nCols === nCols) return last;
    } catch {
      /* none saved */
    }
    return { nRows, nCols, wells: {} };
  });
  const [sel, setSel] = React.useState<Set<string>>(new Set());
  const [drag, setDrag] = React.useState<[number, number] | null>(null);
  const [group, setGroup] = React.useState("Group A");
  const [x, setX] = React.useState("");
  const [start, setStart] = React.useState(100);
  const [factor, setFactor] = React.useState(0.5);
  const [along, setAlong] = React.useState<"columns" | "rows">("columns");
  const [kind, setKind] = React.useState<PlateTableOptions["kind"]>("column");
  const [blankCorrect, setBlankCorrect] = React.useState(true);
  const [name, setName] = React.useState(file.name.replace(/\.[^.]+$/, ""));
  const [saved, setSaved] = React.useState(loadSaved);
  const groups = mapGroups(map);
  const color = (g: string) => HUES[groups.indexOf(g) % HUES.length];

  React.useEffect(() => {
    const up = () => setDrag(null);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  const used = plates.map((_, i) => i).filter((i) => use[i]);
  const result = React.useMemo(() => {
    if (!plates.length) return { error: "No plate was found in this file. Plates need a heading row 1, 2, 3… with row letters A, B, C… down the left, or a column of well names (A1, A2…)." };
    try {
      return plateToTable(
        used.map((i) => values[i]),
        used.map((i) => plates[i].label),
        map,
        { kind, blankCorrect, name: name || "Plate" },
      );
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [plates, values, use, map, kind, blankCorrect, name]); // eslint-disable-line react-hooks/exhaustive-deps

  const rect = (a: [number, number], b: [number, number]) => {
    const s = new Set<string>();
    for (let r = Math.min(a[0], b[0]); r <= Math.max(a[0], b[0]); r++) for (let c = Math.min(a[1], b[1]); c <= Math.max(a[1], b[1]); c++) s.add(wellName(r, c));
    return s;
  };
  const pick = (names: string[], add: boolean) => setSel((old) => (add ? new Set([...old, ...names]) : new Set(names)));
  const editWells = (f: (wells: PlateMap["wells"], k: string) => void) => {
    const wells = { ...map.wells };
    sel.forEach((k) => f(wells, k));
    setMap({ ...map, wells });
  };
  const assign = () => {
    const xv = x.trim() === "" ? undefined : Number(x);
    if (xv !== undefined && !Number.isFinite(xv)) return notify("X must be a number.");
    editWells((w, k) => (w[k] = { group: group.trim() || "Group", ...(xv !== undefined ? { x: xv } : w[k]?.group === group.trim() && w[k]?.x != null ? { x: w[k].x } : {}) }));
  };
  const fillDilution = () => {
    const xs = dilutionSeries([...sel], start, factor, along);
    editWells((w, k) => (w[k] = { ...(w[k] ?? { group: group.trim() || "Group" }), x: xs[k] }));
  };
  const nextGroupName = () => {
    let i = groups.length;
    while (groups.includes(`Group ${rowLetter(i)}`)) i++;
    return `Group ${rowLetter(i)}`;
  };

  const doImport = () => {
    if ("error" in result) return;
    localStorage.setItem(LAST_KEY, JSON.stringify(map));
    addTable(result.table, true);
    if (result.notes.length) notify(`Imported “${result.table.name}”: ${result.notes.join(" ")}`);
    onClose();
  };
  const [mapName, setMapName] = React.useState("");
  const saveMap = () => {
    const n = mapName.trim() || groups.slice(0, 3).join(", ") || "Plate map";
    const next = { ...saved, [n]: map };
    localStorage.setItem(SAVED_KEY, JSON.stringify(next));
    setSaved(next);
    setMapName("");
    notify(`Saved the plate map “${n}”.`);
  };
  const loadMapFile = async () => {
    const f = await openFile([{ name: "Plate layout (CSV, Excel)", extensions: ["csv", "tsv", "txt", "xlsx", "xls"] }], true);
    if (!f?.bytes) return;
    const grids = readPlates({ name: f.name, bytes: f.bytes });
    if (!grids.length) return notify("No plate layout was found in that file: it needs a heading row 1, 2, 3… and row letters A, B, C… with a group name in each well.");
    setMap(mapFromGrid(grids[0]));
  };

  const shownVals = values[shown] ?? [];
  return (
    <Modal
      title={`Plate reader import: “${file.name}”`}
      onClose={onClose}
      width={1040}
      footer={
        <>
          <span className="mr-auto self-center text-[11.5px] text-[#7a8796]">
            {plates.length} plate{plates.length === 1 ? "" : "s"} found · {nRows * nCols}-well layout
          </span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={"error" in result} onClick={doImport}>
            Import
          </button>
        </>
      }
    >
      <div className="grid grid-cols-[260px_1fr] gap-4 p-4 text-[12.5px]">
        <div className="space-y-0.5">
          <div className="insp-title">Plates</div>
          <div className="max-h-[120px] space-y-0.5 overflow-auto">
            {plates.map((p, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input type="checkbox" aria-label={`Use ${p.label}`} checked={!!use[i]} onChange={(e) => setUse(use.map((u, k) => (k === i ? e.target.checked : u)))} />
                <button className={`truncate text-left ${shown === i ? "font-semibold text-[#2c5d8f]" : ""}`} onClick={() => setShown(i)} title="Show this plate">
                  {p.label}
                </button>
              </div>
            ))}
          </div>
          <div className="insp-title pt-2">Selected wells ({sel.size})</div>
          <Field label="Group">
            <TextInput value={group} onChange={setGroup} width={130} />
          </Field>
          <Field label="X (dose, time…)">
            <TextInput value={x} onChange={setX} placeholder="none" width={130} />
          </Field>
          <div className="flex flex-wrap gap-1 pt-1">
            <button className="btn" disabled={!sel.size} onClick={assign}>
              Assign
            </button>
            <button className="btn" disabled={!sel.size} onClick={() => editWells((w, k) => (w[k] = { group: "Blank", blank: true }))}>
              Mark blank
            </button>
            <button className="btn" disabled={!sel.size} onClick={() => editWells((w, k) => delete w[k])}>
              Clear
            </button>
            <button className="btn" onClick={() => setGroup(nextGroupName())} title="Next unused group name">
              New group
            </button>
          </div>
          <div className="insp-title pt-2">Dilution series (X)</div>
          <Field label="First X">
            <NumberInput value={start} onChange={setStart} step={1} width={80} />
          </Field>
          <Field label="Each step ×">
            <NumberInput value={factor} onChange={setFactor} step={0.1} width={80} />
          </Field>
          <Field label="Steps along">
            <Select value={along} onChange={setAlong} options={[{ value: "columns", label: "Columns (1, 2, 3…)" }, { value: "rows", label: "Rows (A, B, C…)" }]} width={130} />
          </Field>
          <button className="btn" disabled={!sel.size} onClick={fillDilution}>
            Fill X in selected wells
          </button>
          <div className="insp-title pt-2">Plate map</div>
          <div className="flex flex-wrap gap-1">
            <TextInput value={mapName} onChange={setMapName} placeholder="name to save as" width={130} />
            <button className="btn" onClick={saveMap} disabled={!Object.keys(map.wells).length}>
              Save map
            </button>
            <button className="btn" onClick={loadMapFile}>
              From layout file…
            </button>
            <button className="btn" onClick={() => saveFile(rowsToCsv(mapToRows(map)), "plate map.csv", [{ name: "CSV", extensions: ["csv"] }], "text/csv")}>
              Export…
            </button>
          </div>
          {Object.keys(saved).length > 0 && (
            <Field label="Saved maps">
              <Select
                value=""
                onChange={(k: string) => k && saved[k] && setMap({ ...saved[k], nRows, nCols })}
                options={[{ value: "", label: "Choose…" }, ...Object.keys(saved).map((k) => ({ value: k, label: k }))]}
                width={130}
              />
            </Field>
          )}
          <div className="insp-title pt-2">New table</div>
          <Field label="Name">
            <TextInput value={name} onChange={setName} width={130} />
          </Field>
          <Field label="Table type">
            <Select
              value={kind}
              onChange={setKind}
              options={[
                { value: "column", label: "Column (one per group)" },
                { value: "xy", label: "XY (dose–response)" },
                { value: "grouped", label: "Grouped (row per plate)" },
              ]}
              width={130}
            />
          </Field>
          <Check label="Subtract the mean of blank wells" checked={blankCorrect} onChange={setBlankCorrect} />
        </div>
        <div className="min-w-0">
          <div className={`mb-2 rounded px-2 py-1 text-[11.5px] ${"error" in result && Object.keys(map.wells).length ? "bg-[#fdecea] text-[#b71c1c]" : "error" in result ? "bg-[#eef5fd] text-[#23405f]" : result.notes.length ? "bg-[#fff8e1] text-[#7a5a00]" : "bg-[#eef5fd] text-[#23405f]"}`}>
            {"error" in result ? (Object.keys(map.wells).length || !plates.length ? result.error : "Start by selecting wells and giving them a group.") : `Makes a table with ${result.table.datasets.length} group${result.table.datasets.length === 1 ? "" : "s"} (${result.table.datasets.map((d) => d.title).join(", ")}), ${result.table.nRows} rows. ${result.notes.join(" ")}`}
          </div>
          <div className="mb-1 text-[11.5px] text-[#607d8b]">Drag across wells to select them (⇧ adds to the selection); click a row letter or column number to select it all. Then give the wells a group, an X, or mark them blank.</div>
          <div className="overflow-auto">
            <table className="select-none border-collapse text-[10.5px]" aria-label={`Plate ${plates[shown]?.label ?? ""}`}>
              <thead>
                <tr>
                  <th className="p-0.5">
                    <button className="px-1 text-[#7a8796]" onClick={() => pick([...rect([0, 0], [nRows - 1, nCols - 1])], false)} title="Select every well">
                      ▦
                    </button>
                  </th>
                  {Array.from({ length: nCols }, (_, c) => (
                    <th key={c} className="p-0.5 font-semibold text-[#607d8b]">
                      <button className="w-full" onClick={(e) => pick([...rect([0, c], [nRows - 1, c])], e.shiftKey)}>
                        {c + 1}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: nRows }, (_, r) => (
                  <tr key={r}>
                    <th className="pr-1 font-semibold text-[#607d8b]">
                      <button onClick={(e) => pick([...rect([r, 0], [r, nCols - 1])], e.shiftKey)}>{rowLetter(r)}</button>
                    </th>
                    {Array.from({ length: nCols }, (_, c) => {
                      const k = wellName(r, c);
                      const w = map.wells[k];
                      const on = sel.has(k);
                      const col = w ? (w.blank ? "#9e9e9e" : color(w.group)) : undefined;
                      return (
                        <td
                          key={c}
                          role="button"
                          tabIndex={0}
                          aria-pressed={on}
                          aria-label={`${k}: ${fmtCell(shownVals[r]?.[c] ?? null) || "empty"}${w ? `, ${w.group}${w.x != null ? `, X ${w.x}` : ""}` : ""}`}
                          onMouseDown={(e) => {
                            setDrag([r, c]);
                            pick([k], e.shiftKey);
                          }}
                          onMouseEnter={() => drag && setSel((old) => new Set([...old, ...rect(drag, [r, c])]))}
                          onKeyDown={(e) => {
                            if (e.key === " " || e.key === "Enter") {
                              e.preventDefault();
                              pick([k], true);
                            }
                          }}
                          className="cursor-pointer p-0"
                        >
                          <div
                            className="m-[1px] flex h-[38px] w-[52px] flex-col justify-between rounded border px-1 py-0.5"
                            style={{
                              borderColor: on ? "#1565c0" : col ?? "#cfd8e3",
                              borderWidth: on ? 2 : 1,
                              background: col ? `${col}22` : "#fff",
                            }}
                          >
                            <span className="flex justify-between gap-0.5 tabular-nums">
                              <span className="truncate text-[9px] text-[#7a8796]" title={w?.x != null ? `X = ${w.x}` : undefined}>
                                {w?.x != null ? w.x : ""}
                              </span>
                              <span className="text-[#263238]">{fmtCell(shownVals[r]?.[c] ?? null)}</span>
                            </span>
                            <span className="truncate text-[9px] leading-tight" style={{ color: col ?? "#9aa5b1" }}>
                              {w ? w.group : ""}
                            </span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {groups.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
              {groups.map((g) => (
                <button key={g} className="flex items-center gap-1" onClick={() => pick(Object.keys(map.wells).filter((k) => map.wells[k].group === g && !map.wells[k].blank), false)} title="Select this group's wells">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color(g) }} />
                  {g} ({Object.values(map.wells).filter((w) => w.group === g && !w.blank).length})
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
