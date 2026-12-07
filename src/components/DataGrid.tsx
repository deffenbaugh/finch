import React from "react";
import { Plus, Minus, Ban, Link2, Rows3, Trash2, Wand2, Sigma } from "lucide-react";
import type { DataTable } from "../types";
import { useStore } from "../store/project";
import { letter, newDataSet, subcolumnCount, TABLE_KIND_LABEL } from "../lib/factory";
import { exKey, normalizeShape } from "../lib/tableData";
import { NumberInput, TableIcon } from "./common";
import { num } from "../lib/io";
import { confirmAsk, linkTableToFile, moveDataset, notify, reloadLinkedTable, remapTableReferences, unlinkTable } from "../lib/actions";
import { shortPath } from "../lib/templates";
import { useReorder } from "./reorder";
import { evaluateTable, previewFormula, remapFormulaKeys, rewriteFormulaRefs, shiftFormulaRows, suggestions } from "../lib/formulas";

type ColDesc = { kind: "title" } | { kind: "x" } | { kind: "y"; ds: number; sub: number };
interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

const norm = (s: Rect) => ({ rMin: Math.min(s.r0, s.r1), rMax: Math.max(s.r0, s.r1), cMin: Math.min(s.c0, s.c1), cMax: Math.max(s.c0, s.c1) });

function columnsFor(t: DataTable): ColDesc[] {
  const cols: ColDesc[] = [{ kind: "title" }];
  if (t.kind === "xy" || t.kind === "survival") cols.push({ kind: "x" });
  const nSub = subcolumnCount(t);
  t.datasets.forEach((_, ds) => {
    for (let sub = 0; sub < nSub; sub++) cols.push({ kind: "y", ds, sub });
  });
  return cols;
}

function subLabel(t: DataTable, ds: number, sub: number): string {
  const L = letter(ds);
  if (t.entryMode === "meanSdN") return ["Mean", "SD", "N"][sub];
  if (t.entryMode === "meanSemN") return ["Mean", "SEM", "N"][sub];
  if (subcolumnCount(t) === 1) return t.kind === "survival" ? "1=event 0=cens." : t.kind === "contingency" ? "" : `${L}`;
  if (t.kind === "nested") return `${L}:${sub + 1}`;
  return `${L}:Y${sub + 1}`;
}

function fmtCell(v: number | null): string {
  if (v == null) return "";
  return String(Number(v.toPrecision(12)));
}

export function DataGrid({ table: t }: { table: DataTable }) {
  const apply = useStore((s) => s.apply);
  /** Linked tables take their values from the file; returns true (and explains) when an edit is blocked. */
  const lockedNotice = () => {
    if (!t.link) return false;
    notify(`“${t.name}” is linked to ${t.link.path.split("/").pop()}. Edit that file (Finch updates when you save it), or click Unlink to edit here.`);
    return true;
  };
  const setDialog = useStore((s) => s.setDialog);
  const cols = React.useMemo(() => columnsFor(t), [t]);
  const firstY = cols.findIndex((c) => c.kind === "y");
  const nSub = subcolumnCount(t);
  const displayRows = Math.max(t.nRows + 25, 40);
  const [sel, setSel] = React.useState<Rect>({ r0: 0, c0: firstY, r1: 0, c1: firstY });
  const [editing, setEditing] = React.useState<{ r: number; c: number; text: string; typed?: boolean } | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [headerEdit, setHeaderEdit] = React.useState<{ ds: number | "x"; text: string } | null>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  /** Hidden, selected textarea that owns keyboard focus so native ⌘C / ⌘V / Edit-menu clipboard always works. */
  const clipRef = React.useRef<HTMLTextAreaElement>(null);
  const focusGrid = () => {
    const ta = clipRef.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    ta.select();
  };
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    setSel({ r0: 0, c0: firstY, r1: 0, c1: firstY });
    setEditing(null);
    focusGrid();
  }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const keyAt = (r: number, c: number): string | null => {
    const cd = cols[c];
    if (!cd || cd.kind === "title") return null;
    return cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
  };
  const formulaAt = (r: number, c: number) => {
    const k = keyAt(r, c);
    return k ? t.formulas?.[k] : undefined;
  };
  const formulaResults = React.useMemo(() => (t.formulas && Object.keys(t.formulas).length ? evaluateTable(t) : null), [t]);
  /** Displayed text (formula cells show their result, or an error code). */
  const cellText = (r: number, c: number): string => {
    const cd = cols[c];
    if (!cd) return "";
    if (cd.kind === "title") return t.rowTitles[r] ?? "";
    const k = keyAt(r, c)!;
    const fr = formulaResults?.get(k);
    if (fr?.error) return fr.error;
    if (fr && fr.value != null) return fmtCell(Number(fr.value.toPrecision(8)));
    if (cd.kind === "x") return fmtCell(t.x[r] ?? null);
    return fmtCell(t.datasets[cd.ds]?.values[cd.sub]?.[r] ?? null);
  };
  /** Text shown when a cell is opened for editing (the formula itself, if any). */
  const editText = (r: number, c: number) => formulaAt(r, c) ?? cellText(r, c);

  /** Excel-style fill down: copy the top cell's formula (or value) to the rest of the selection. */
  const fillDown = () => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    if (rMax === rMin) return;
    const block: string[][] = [];
    for (let r = rMin + 1; r <= rMax; r++) {
      const row: string[] = [];
      for (let c = cMin; c <= cMax; c++) {
        const f = formulaAt(rMin, c);
        row.push(f ? shiftFormulaRows(f, r - rMin) : cellText(rMin, c));
      }
      block.push(row);
    }
    writeBlock(rMin + 1, cMin, block);
  };
  const excluded = (r: number, c: number) => {
    const cd = cols[c];
    if (!cd || cd.kind === "title") return false;
    return t.excluded.includes(cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r));
  };

  /** Write a block of text values starting at (r, c); grows rows and data sets as needed. */
  const writeBlock = (r0: number, c0: number, block: string[][], key?: string) => {
    if (lockedNotice()) return;
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      const ns = subcolumnCount(tt);
      const baseCols = columnsFor(tt);
      const fy = baseCols.findIndex((c) => c.kind === "y");
      block.forEach((row, i) =>
        row.forEach((text, j) => {
          const r = r0 + i;
          const c = c0 + j;
          let cd: ColDesc | undefined = baseCols[c];
          if (!cd && c >= fy) {
            const idx = c - fy;
            const ds = Math.floor(idx / ns);
            while (tt.datasets.length <= ds) tt.datasets.push(newDataSet(`Data Set-${letter(tt.datasets.length)}`, ns, tt.nRows));
            cd = { kind: "y", ds, sub: idx % ns };
          }
          if (!cd) return;
          if (r >= tt.nRows) tt.nRows = r + 1;
          normalizeShape(tt);
          if (cd.kind === "title") {
            tt.rowTitles[r] = text;
            return;
          }
          const fk = cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
          const isFormula = /^=.+/.test(text.trim());
          if (isFormula) tt.formulas = { ...(tt.formulas ?? {}), [fk]: text.trim() };
          else if (tt.formulas?.[fk] !== undefined) {
            const { [fk]: _gone, ...rest } = tt.formulas;
            tt.formulas = rest;
          }
          const v = isFormula ? null : num(text);
          if (cd.kind === "x") tt.x[r] = v;
          else tt.datasets[cd.ds].values[cd.sub][r] = v;
        }),
      );
      normalizeShape(tt);
    }, key);
  };

  const clearSelection = () => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    writeBlock(
      rMin,
      cMin,
      Array.from({ length: rMax - rMin + 1 }, () => new Array(cMax - cMin + 1).fill("")),
    );
  };

  const toggleExclude = (exclude?: boolean) => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      const set = new Set(tt.excluded);
      let anyIncluded = false;
      const keys: string[] = [];
      for (let r = rMin; r <= rMax; r++)
        for (let c = cMin; c <= cMax; c++) {
          const cd = cols[c];
          if (!cd || cd.kind === "title") continue;
          const k = cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
          keys.push(k);
          if (!set.has(k)) anyIncluded = true;
        }
      const doExclude = exclude ?? anyIncluded;
      keys.forEach((k) => (doExclude ? set.add(k) : set.delete(k)));
      tt.excluded = [...set];
    });
  };

  const shiftRows = (at: number, count: number) => {
    if (lockedNotice()) return;
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      normalizeShape(tt);
      const oldRows = tt.nRows;
      // deleting past the last row only removes the rows that exist
      if (count < 0) count = -Math.min(-count, Math.max(0, tt.nRows - at));
      if (count === 0) return;
      const ins = <T,>(arr: T[], fill: T) => (count > 0 ? arr.splice(at, 0, ...new Array(count).fill(fill)) : arr.splice(at, -count));
      ins(tt.x, null);
      ins(tt.rowTitles, "");
      tt.datasets.forEach((ds) => ds.values.forEach((col) => ins(col, null)));
      tt.nRows = Math.max(1, tt.nRows + count);
      tt.excluded = tt.excluded
        .map((k) => {
          const [a, b, r] = k.split(":").map(Number);
          if (r < at) return k;
          if (count < 0 && r < at - count) return null;
          return exKey(a, b, r + count);
        })
        .filter((k): k is string => !!k);
      remapFormulaKeys(tt, (a, b, r) => (r < at ? exKey(a, b, r) : count < 0 && r < at - count ? null : exKey(a, b, r + count)));
      const rowMap = (r: number) => (r < at ? r : count < 0 && r < at - count ? null : r + count);
      rewriteFormulaRefs(tt, { row: rowMap, oldRows });
      remapTableReferences(d, tt.id, { row: rowMap });
      normalizeShape(tt);
    });
  };

  const move = (dr: number, dc: number, extend = false) => {
    setSel((s) => {
      const r = Math.max(0, Math.min(displayRows - 1, s.r1 + dr));
      const c = Math.max(0, Math.min(cols.length - 1, s.c1 + dc));
      return extend ? { ...s, r1: r, c1: c } : { r0: r, c0: c, r1: r, c1: c };
    });
  };

  const commitEdit = (then?: () => void) => {
    if (editing) {
      writeBlock(editing.r, editing.c, [[editing.text]]);
      setEditing(null);
    }
    then?.();
    focusGrid();
  };

  // Clipboard via DOM events: works with ⌘C/⌘V and the Edit menu alike
  React.useEffect(() => {
    const active = () => !!clipRef.current && document.activeElement === clipRef.current && !editing;
    const onCopy = (e: ClipboardEvent) => {
      if (!active()) return;
      const { rMin, rMax, cMin, cMax } = norm(sel);
      const lines: string[] = [];
      for (let r = rMin; r <= rMax; r++) {
        const cells: string[] = [];
        for (let c = cMin; c <= cMax; c++) cells.push(cellText(r, c));
        lines.push(cells.join("\t"));
      }
      e.clipboardData?.setData("text/plain", lines.join("\n"));
      e.preventDefault();
    };
    const onCut = (e: ClipboardEvent) => {
      if (!active()) return;
      onCopy(e);
      clearSelection();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!active()) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text) return;
      e.preventDefault();
      const rows = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
      const block = rows.map((line) => (line.includes("\t") ? line.split("\t") : line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).length > 1 && !/^\s*-?\d+,\d+\s*$/.test(line) ? line.split(",") : [line]));
      const { rMin, cMin } = norm(sel);
      writeBlock(rMin, cMin, block);
      setSel({ r0: rMin, c0: cMin, r1: rMin + block.length - 1, c1: cMin + Math.max(...block.map((b) => b.length)) - 1 });
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  });

  // Mirror the selection as TSV in the hidden textarea (so native copy has a real text selection)
  React.useEffect(() => {
    const ta = clipRef.current;
    if (!ta) return;
    const { rMin, rMax, cMin, cMax } = norm(sel);
    const lines: string[] = [];
    for (let r = rMin; r <= Math.min(rMax, rMin + 2000); r++) {
      const cells: string[] = [];
      for (let c = cMin; c <= cMax; c++) cells.push(cellText(r, c));
      lines.push(cells.join("\t"));
    }
    ta.value = lines.join("\n") || " ";
    if (document.activeElement === ta) ta.select();
  });

  // Keep the focused cell visible
  React.useEffect(() => {
    const el = scrollRef.current?.querySelector(`[data-cell="${sel.r1}-${sel.c1}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sel.r1, sel.c1]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || headerEdit) return;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && (e.key === "a" || e.key === "A")) {
      e.preventDefault();
      setSel({ r0: 0, c0: 0, r1: Math.max(0, t.nRows - 1), c1: cols.length - 1 });
      return;
    }
    if (meta) return; // let ⌘Z / ⌘C etc. through
    switch (e.key) {
      case "ArrowUp":
        e.preventDefault();
        return move(-1, 0, e.shiftKey);
      case "ArrowDown":
        e.preventDefault();
        return move(1, 0, e.shiftKey);
      case "ArrowLeft":
        e.preventDefault();
        return move(0, -1, e.shiftKey);
      case "ArrowRight":
        e.preventDefault();
        return move(0, 1, e.shiftKey);
      case "Tab":
        e.preventDefault();
        return move(0, e.shiftKey ? -1 : 1);
      case "Enter":
        e.preventDefault();
        return move(e.shiftKey ? -1 : 1, 0);
      case "F2":
        e.preventDefault();
        return setEditing({ r: sel.r1, c: sel.c1, text: editText(sel.r1, sel.c1) });
      case "Delete":
      case "Backspace":
        e.preventDefault();
        return clearSelection();
      case "Escape":
        return setMenu(null);
    }
    if (e.key.length === 1 && !e.altKey) {
      e.preventDefault();
      setSel((s) => ({ r0: s.r1, c0: s.c1, r1: s.r1, c1: s.c1 }));
      setEditing({ r: sel.r1, c: sel.c1, text: e.key, typed: true });
    }
  };

  const dragging = React.useRef(false);
  const { rMin, rMax, cMin, cMax } = norm(sel);
  const colWidth = (cd: ColDesc) =>
    cd.kind === "title" ? 118 : cd.kind === "x" ? 84 : nSub === 1 ? Math.max(76, Math.min(200, 8 * (t.datasets[cd.ds]?.title.length ?? 0) + (t.kind === "multivar" ? 30 : 92))) : 76;

  const commitHeader = () => {
    if (!headerEdit) return;
    const text = headerEdit.text;
    const target = headerEdit.ds;
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      if (target === "x") tt.xTitle = text;
      else tt.datasets[target].title = text;
    });
    setHeaderEdit(null);
    focusGrid();
  };

  const addDataSet = () =>
    !lockedNotice() &&
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      tt.datasets.push(newDataSet(tt.kind === "column" ? `Data Set-${letter(tt.datasets.length)}` : `Group ${letter(tt.datasets.length)}`, subcolumnCount(tt), tt.nRows));
    });

  const deleteDataSet = (ds: number) =>
    !lockedNotice() &&
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      if (tt.datasets.length <= 1) return;
      tt.datasets.splice(ds, 1);
      tt.excluded = tt.excluded
        .map((k) => {
          const [a, b, r] = k.split(":").map(Number);
          if (a === ds) return null;
          return a > ds ? exKey(a - 1, b, r) : k;
        })
        .filter((k): k is string => !!k);
      remapFormulaKeys(tt, (a, b, r) => (a === ds ? null : exKey(a > ds ? a - 1 : a, b, r)));
      const dsMap = (a: number) => (a === ds ? null : a > ds ? a - 1 : a);
      rewriteFormulaRefs(tt, { col: dsMap });
      remapTableReferences(d, tt.id, { ds: dsMap });
    });

  /** Reorder the data rows (rows ≥ nRows are untouched). */
  const permuteRows = (order: number[]) =>
    !lockedNotice() &&
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      normalizeShape(tt);
      const n = order.length;
      const pick = <T,>(arr: T[]) => {
        const head = order.map((i) => arr[i]);
        arr.splice(0, n, ...head);
      };
      pick(tt.x);
      pick(tt.rowTitles);
      tt.datasets.forEach((ds) => ds.values.forEach((col) => pick(col)));
      const inv = new Map(order.map((from, to) => [from, to]));
      tt.excluded = tt.excluded.map((k) => {
        const [a, b, r] = k.split(":").map(Number);
        return inv.has(r) ? exKey(a, b, inv.get(r)!) : k;
      });
      remapFormulaKeys(tt, (a, b, r) => exKey(a, b, inv.has(r) ? inv.get(r)! : r));
      const rowMap = (r: number) => (inv.has(r) ? inv.get(r)! : r);
      rewriteFormulaRefs(tt, { row: rowMap });
      remapTableReferences(d, tt.id, { row: rowMap });
    });

  const moveRow = (from: number, to: number) => {
    const order = Array.from({ length: t.nRows }, (_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    permuteRows(order);
    setSel({ r0: to, c0: 0, r1: to, c1: Math.max(0, cols.length - 1) });
  };
  const colDrag = useReorder(`grid-col-${t.id}`, "x", (from, to) => moveDataset(t.id, from, to));
  const rowDrag = useReorder(`grid-row-${t.id}`, "y", (from, to) => moveRow(from, to));

  const sortRows = (by: "x" | "title") => {
    const n = t.nRows;
    const idx = Array.from({ length: n }, (_, i) => i);
    const useX = by === "x" && (t.kind === "xy" || t.kind === "survival");
    idx.sort((a, b) => {
      if (useX) {
        const xa = t.x[a];
        const xb = t.x[b];
        if (xa == null && xb == null) return a - b;
        if (xa == null) return 1;
        if (xb == null) return -1;
        return xa - xb || a - b;
      }
      const ta = t.rowTitles[a] ?? "";
      const tb = t.rowTitles[b] ?? "";
      if (!ta && !tb) return a - b;
      if (!ta) return 1;
      if (!tb) return -1;
      return ta.localeCompare(tb, undefined, { numeric: true }) || a - b;
    });
    permuteRows(idx);
  };

  const pasteClipboard = async (transpose: boolean) => {
    let text = "";
    try {
      const { isTauri } = await import("@tauri-apps/api/core");
      if (isTauri()) text = await (await import("@tauri-apps/plugin-clipboard-manager")).readText();
      else text = await navigator.clipboard.readText();
    } catch {
      text = "";
    }
    if (!text) return;
    const rows = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    const w = Math.max(...rows.map((r) => r.length));
    const tr = transpose ? Array.from({ length: w }, (_, j) => rows.map((r) => r[j] ?? "")) : rows;
    const { rMin: r0, cMin: c0 } = norm(sel);
    writeBlock(r0, c0, tr);
    setSel({ r0, c0, r1: r0 + tr.length - 1, c1: c0 + Math.max(...tr.map((r) => r.length)) - 1 });
  };

  // Commands from the native menu bar
  React.useEffect(() => {
    const h = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "pasteTranspose") pasteClipboard(true);
      else if (c === "pasteText") pasteClipboard(false);
      else if (c === "clear") clearSelection();
      else if (c === "exclude") toggleExclude();
      else if (c === "sortX") sortRows("x");
      else if (c === "sortTitle") sortRows("title");
      else if (c === "reverseRows") permuteRows(Array.from({ length: t.nRows }, (_, i) => t.nRows - 1 - i));
      else if (c === "insertRow") shiftRows(rMin, rMax - rMin + 1);
      else if (c === "deleteRows") shiftRows(rMin, -(rMax - rMin + 1));
      else if (c === "addDataset") addDataSet();
      else return;
      setTimeout(focusGrid, 0);
    };
    window.addEventListener("sp-command", h);
    return () => window.removeEventListener("sp-command", h);
  });

  const menuCol = cols[cMin];
  const menuDs = menuCol && menuCol.kind === "y" ? menuCol.ds : null;
  /** What one data set is called for this kind of table. */
  const noun = t.kind === "xy" ? "data set" : t.kind === "multivar" ? "variable" : t.kind === "contingency" ? "column" : "group";
  const selCol = cols[cMin];
  const selDs = selCol && selCol.kind === "y" ? selCol.ds : null;
  const removeDs = selDs ?? t.datasets.length - 1;
  const askDelete = (ds: number) => confirmAsk(`Delete ${noun} "${t.datasets[ds]?.title}" and its values?`).then((ok) => ok && deleteDataSet(ds));

  const sumW = cols.reduce((s, c) => s + colWidth(c), 0) + 44;

  return (
    <div className="flex h-full flex-col">
      {/* Sheet toolbar */}
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-sp-border bg-[#f5f8fb] px-3 py-1.5 text-[12px] [&>*]:shrink-0">
        <TableIcon kind={t.kind} size={16} />
        <span className="max-w-[260px] truncate font-semibold text-[#1d3557]" title={t.name}>
          {t.name}
        </span>
        <span className="text-[#7a8796]">
          {TABLE_KIND_LABEL[t.kind]} table{t.entryMode !== "replicates" ? ` · ${t.entryMode === "meanSdN" ? "Mean, SD, N" : "Mean, SEM, N"}` : ""}
        </span>
        <div className="mx-2 h-4 w-px bg-sp-border" />
        {(t.kind === "xy" || t.kind === "grouped") && t.entryMode === "replicates" && (
          <label className="flex items-center gap-1 whitespace-nowrap" title="Number of replicate values (subcolumns) per data set">
            Replicates:
            <NumberInput
              value={t.replicates}
              min={1}
              max={50}
              width={50}
              onChange={(v) =>
                apply((d) => {
                  const tt = d.tables.find((x) => x.id === t.id)!;
                  tt.replicates = Math.max(1, Math.min(50, Math.round(v)));
                  normalizeShape(tt);
                }, `reps-${t.id}`)
              }
            />
          </label>
        )}
        <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={addDataSet}>
          <Plus size={12} /> Add {noun}
        </button>
        <button
          className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2"
          disabled={t.datasets.length <= 1}
          onClick={() => askDelete(removeDs)}
          title={t.datasets.length <= 1 ? `A table needs at least one ${noun}` : `Remove ${noun} "${t.datasets[removeDs]?.title}" (${selDs !== null ? "the selected one" : "the last one; select a cell to choose another"})`}
        >
          <Minus size={12} /> Remove {noun}
        </button>
        <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => shiftRows(rMin, rMax - rMin + 1)} title="Insert rows above the selection">
          <Rows3 size={13} />
        </button>
        <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => shiftRows(rMin, -(rMax - rMin + 1))} title="Delete selected rows">
          <Trash2 size={13} />
        </button>
        <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => toggleExclude()} title="Exclude / include the selected values (⌘E)">
          <Ban size={13} />
        </button>
        <div className="ml-auto flex gap-2">
          {!t.link && (
            <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => linkTableToFile(t.id)} title="Take this table's data from a CSV file and keep it updated when the file changes">
              <Link2 size={12} /> Link to CSV…
            </button>
          )}
          {t.kind !== "contingency" && t.kind !== "survival" && (
            <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => setDialog({ kind: "transform", tableId: t.id })}>
              <Wand2 size={12} /> Transform
            </button>
          )}
          <button className="btn btn-primary flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => setDialog({ kind: "analyze", tableId: t.id })}>
            <Sigma size={12} /> Analyze
          </button>
        </div>
      </div>

      {t.link && (
        <div className={`flex items-center gap-2 border-b px-3 py-1 text-[11.5px] ${t.link.missing ? "border-[#f0c36d] bg-[#fff8e1] text-[#7a5a00]" : "border-[#b9d3ee] bg-[#eef5fd] text-[#23405f]"}`}>
          <Link2 size={13} className="shrink-0" />
          <span className="truncate" title={t.link.path}>
            {t.link.missing ? "Linked file not found: " : "Linked to "}
            <b>{shortPath(t.link.path)}</b>
            {t.link.missing ? ". Was it moved or renamed?" : ". Values update automatically when you save the file."}
          </span>
          <div className="ml-auto flex shrink-0 gap-1.5">
            {t.link.missing ? (
              <button className="btn h-[22px] !px-2" onClick={() => linkTableToFile(t.id)}>
                Find file…
              </button>
            ) : (
              <button className="btn h-[22px] !px-2" onClick={() => reloadLinkedTable(t.id)}>
                Update now
              </button>
            )}
            <button className="btn h-[22px] !px-2" onClick={() => confirmAsk(`Unlink “${t.name}” from ${t.link!.path.split("/").pop()}? The current values stay in the project and become editable here.`).then((ok) => ok && unlinkTable(t.id))}>
              Unlink
            </button>
          </div>
        </div>
      )}
      <div
        ref={containerRef}
        tabIndex={-1}
        onFocus={(e) => e.target === containerRef.current && focusGrid()}
        onKeyDown={onKeyDown}
        className="relative flex-1 overflow-hidden outline-none"
        onMouseUp={() => (dragging.current = false)}
        onClick={() => setMenu(null)}
      >
        <textarea
          ref={clipRef}
          data-grid-clipboard="1"
          aria-label="Grid clipboard"
          className="pointer-events-none absolute left-0 top-0 h-px w-px opacity-0"
          defaultValue=""
          onChange={() => undefined}
          tabIndex={-1}
        />
        <div ref={scrollRef} className="h-full overflow-auto bg-white" onMouseDown={() => !editing && setTimeout(focusGrid, 0)}>
          <table className="border-separate border-spacing-0" style={{ width: sumW, tableLayout: "fixed" }}>
            <colgroup>
              <col style={{ width: 44 }} />
              {cols.map((c, i) => (
                <col key={i} style={{ width: colWidth(c) }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-20">
              <tr>
                <th className="sticky left-0 z-30 border-b border-r border-[#b9c6d5] bg-[#dfe7f1]" rowSpan={2} />
                <th className="sticky left-[44px] z-30 border-b border-r border-[#b9c6d5] bg-[#dfe7f1] text-[11px] font-medium text-[#4f6479]" rowSpan={2}>
                  {t.kind === "grouped" ? "Row factor" : t.kind === "contingency" ? "Outcome" : "Title"}
                </th>
                {cols.some((c) => c.kind === "x") && (
                  <th className="border-b border-r border-[#b9c6d5] bg-[#d5e8d4] px-1 text-[12px] font-semibold text-[#1b5e20]" rowSpan={2} onClick={() => headerEdit?.ds !== "x" && setHeaderEdit({ ds: "x", text: t.xTitle })} style={{ cursor: "text" }}>
                    {headerEdit?.ds === "x" ? (
                      <input autoFocus className="insp-input w-full" value={headerEdit.text} onChange={(e) => setHeaderEdit({ ds: "x", text: e.target.value })} onBlur={commitHeader} onKeyDown={(e) => e.key === "Enter" && commitHeader()} />
                    ) : (
                      <span title="Click to rename">{t.kind === "survival" ? `X: ${t.xTitle}` : `X: ${t.xTitle}`}</span>
                    )}
                  </th>
                )}
                {t.datasets.map((d, ds) => (
                  <th
                    key={d.id}
                    colSpan={nSub}
                    {...colDrag.attrs(ds)}
                    onPointerDown={(e) => headerEdit?.ds !== ds && colDrag.start(e, ds)}
                    className="group border-b border-r border-[#b9c6d5] bg-[#dfe7f1] px-1 text-[12px] font-semibold text-[#1d3557]"
                    onClick={() => headerEdit?.ds !== ds && setHeaderEdit({ ds, text: d.title })}
                    style={{ cursor: "grab", ...colDrag.indicator(ds, t.datasets.length) }}
                    title="Click to rename · drag to reorder"
                  >
                    {headerEdit?.ds === ds ? (
                      <input autoFocus className="insp-input w-full" value={headerEdit.text} onChange={(e) => setHeaderEdit({ ds, text: e.target.value })} onBlur={commitHeader} onKeyDown={(e) => e.key === "Enter" && commitHeader()} />
                    ) : (
                      <div className="flex items-center justify-center gap-1">
                        {t.kind !== "multivar" && <span className="text-[#7a8796]">{t.kind === "grouped" || t.kind === "contingency" ? "" : "Group "}{letter(ds)}</span>}
                        <span className="truncate">{d.title}</span>
                        {t.datasets.length > 1 && (
                          <button className="ml-1 text-[#8a97a6] opacity-40 hover:text-red-600 group-hover:opacity-100" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => {
                              e.stopPropagation();
                              askDelete(ds);
                            }} title={`Delete ${noun}`}>
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </th>
                ))}
              </tr>
              <tr>
                {cols.map((cd, i) =>
                  cd.kind === "y" ? (
                    <th key={i} className="border-b border-r border-[#b9c6d5] bg-[#ebf0f6] text-[10.5px] font-medium text-[#4f6479]">
                      {subLabel(t, cd.ds, cd.sub)}
                    </th>
                  ) : null,
                )}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: displayRows }, (_, r) => (
                <tr key={r}>
                  <td
                    className="grid-cell sticky left-0 z-10 cursor-grab bg-[#eef2f7] text-right text-[10.5px] text-[#7a8796]"
                    {...(r < t.nRows ? rowDrag.attrs(r) : {})}
                    title={r < t.nRows ? "Click to select the row · drag to move it" : undefined}
                    onPointerDown={(e) => r < t.nRows && rowDrag.start(e, r)}
                    onClick={() => {
                      setSel({ r0: r, c0: 0, r1: r, c1: cols.length - 1 });
                      focusGrid();
                    }}
                    style={rowDrag.indicator(r, t.nRows)}
                  >
                    {r + 1}
                  </td>
                  {cols.map((cd, c) => {
                    const inSel = r >= rMin && r <= rMax && c >= cMin && c <= cMax;
                    const isFocus = r === sel.r1 && c === sel.c1;
                    const isEdit = editing && editing.r === r && editing.c === c;
                    const ex = excluded(r, c);
                    const isTitle = cd.kind === "title";
                    const bg = inSel ? (isFocus ? "var(--g-cell)" : "var(--g-sel)") : isTitle ? "var(--g-title)" : cd.kind === "x" ? "var(--g-x)" : r >= t.nRows ? "var(--g-cell-empty)" : "var(--g-cell)";
                    return (
                      <td
                        key={c}
                        data-cell={`${r}-${c}`}
                        className={`grid-cell ${isTitle ? "sticky left-[44px] z-10 text-left" : "text-right"} ${ex ? "grid-excluded" : ""}`}
                        style={{
                          background: bg,
                          outline: isFocus ? "2px solid #2f6fbd" : undefined,
                          outlineOffset: -2,
                          ...(formulaAt(r, c) ? { backgroundImage: "linear-gradient(135deg, #2e7d32 0 4px, transparent 4px)", color: formulaResults?.get(keyAt(r, c)!)?.error ? "#c62828" : "#1b5e20" } : {}),
                        }}
                        title={formulaAt(r, c) ? `${formulaAt(r, c)}${formulaResults?.get(keyAt(r, c)!)?.message ? `\n${formulaResults.get(keyAt(r, c)!)!.message}` : ""}` : undefined}
                        onMouseDown={(e) => {
                          if (e.button === 2) {
                            if (!inSel) setSel({ r0: r, c0: c, r1: r, c1: c });
                            return;
                          }
                          if (editing) commitEdit();
                          dragging.current = true;
                          setSel((s) => (e.shiftKey ? { ...s, r1: r, c1: c } : { r0: r, c0: c, r1: r, c1: c }));
                          focusGrid();
                          e.preventDefault();
                        }}
                        onMouseEnter={() => dragging.current && setSel((s) => ({ ...s, r1: r, c1: c }))}
                        onDoubleClick={() => setEditing({ r, c, text: editText(r, c) })}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          const box = containerRef.current!.getBoundingClientRect();
                          setMenu({ x: e.clientX - box.left, y: e.clientY - box.top });
                        }}
                      >
                        {isEdit ? (
                          <CellEditor
                            table={t}
                            cellKey={keyAt(r, c)}
                            alignLeft={isTitle}
                            typed={!!editing!.typed}
                            text={editing!.text}
                            onText={(text) => setEditing({ ...editing!, text })}
                            onCommit={(dr, dc) => commitEdit(() => (dr || dc ? move(dr, dc) : undefined))}
                            onCancel={() => (setEditing(null), focusGrid())}
                          />
                        ) : (
                          cellText(r, c)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {menu && (
          <div className="absolute z-40 min-w-[190px] rounded-md border border-[#b8c4d2] bg-white py-1 text-[12px] shadow-xl" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
            {([
              { label: "Cut", hint: "⌘X", act: () => (focusGrid(), document.execCommand("cut")) },
              { label: "Copy", hint: "⌘C", act: () => (focusGrid(), document.execCommand("copy")) },
              { label: "Paste", hint: "⌘V", act: () => pasteClipboard(false) },
              { label: "Paste transposed", hint: "⇧⌘V", act: () => pasteClipboard(true) },
              { label: "Clear", hint: "⌫", act: clearSelection },
              ...(rMax > rMin ? [{ label: "Fill down (copy top cell’s formula or value)", act: fillDown }] : []),
              { sep: true },
              { label: "Exclude value(s)", hint: "⌘E", act: () => toggleExclude(true) },
              { label: "Include value(s)", act: () => toggleExclude(false) },
              { sep: true },
              { label: "Insert row(s) above", act: () => shiftRows(rMin, rMax - rMin + 1) },
              { label: "Delete row(s)", act: () => shiftRows(rMin, -(rMax - rMin + 1)) },
              ...(rMin === rMax && rMin < t.nRows
                ? [
                    { label: "Move row up", act: () => rMin > 0 && moveRow(rMin, rMin - 1), disabled: rMin === 0 },
                    { label: "Move row down", act: () => rMin < t.nRows - 1 && moveRow(rMin, rMin + 1), disabled: rMin >= t.nRows - 1 },
                  ]
                : []),
              { sep: true },
              ...(menuDs !== null
                ? [
                    { label: `Move ${noun} “${t.datasets[menuDs]?.title}” left`, act: () => moveDataset(t.id, menuDs, menuDs - 1), disabled: menuDs === 0 },
                    { label: `Move ${noun} “${t.datasets[menuDs]?.title}” right`, act: () => moveDataset(t.id, menuDs, menuDs + 1), disabled: menuDs >= t.datasets.length - 1 },
                    { label: `Delete ${noun} “${t.datasets[menuDs]?.title}”…`, act: () => askDelete(menuDs), disabled: t.datasets.length <= 1 },
                  ]
                : []),
              { label: `Add ${noun}`, act: addDataSet },
            ] as Array<{ label?: string; hint?: string; act?: () => void; disabled?: boolean; sep?: boolean }>).map((it, i) =>
              it.sep ? (
                <div key={i} className="my-1 h-px bg-[#e1e6ec]" />
              ) : (
                <button
                  key={i}
                  disabled={it.disabled}
                  className="flex w-full items-center px-3 py-1 text-left hover:bg-sp-select disabled:text-[#a8b2bd] disabled:hover:bg-transparent"
                  onClick={() => {
                    setMenu(null);
                    it.act!();
                    setTimeout(focusGrid, 0);
                  }}
                >
                  <span className="flex-1">{it.label}</span>
                  {it.hint && <span className="ml-6 text-[11px] text-[#8a97a6]">{it.hint}</span>}
                </button>
              ),
            )}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-sp-border bg-[#f5f8fb] px-3 py-1 text-[10.5px] text-[#7a8796]">
        Type to enter values · start with = for a formula (e.g. =A*2, =AVERAGE(A1:A5)) · Enter/Tab to move · ⌘C / ⌘V to copy and paste from Excel or Numbers · Right-click to exclude outliers (shown in <span className="grid-excluded">blue italics</span>)
      </div>
    </div>
  );
}

/** In-cell editor; with a leading "=" it suggests functions / columns and previews the result. */
function CellEditor({ table, cellKey, alignLeft, typed, text, onText, onCommit, onCancel }: { table: DataTable; cellKey: string | null; alignLeft: boolean; typed: boolean; text: string; onText: (t: string) => void; onCommit: (dr: number, dc: number) => void; onCancel: () => void }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [pick, setPick] = React.useState(0);
  const isFormula = !!cellKey && text.startsWith("=");
  const caretText = ref.current ? text.slice(0, ref.current.selectionStart ?? text.length) : text;
  const sugg = isFormula ? suggestions(table, caretText) : [];
  const preview = isFormula && text.length > 1 ? previewFormula(table, cellKey!, text) : null;
  React.useEffect(() => setPick(0), [sugg.length, caretText]);
  const accept = (i: number) => {
    const s0 = sugg[i];
    if (!s0 || !ref.current) return;
    const pos = ref.current.selectionStart ?? text.length;
    const before = text.slice(0, pos).replace(/[A-Za-z_][A-Za-z0-9_]*$/, "");
    const next = before + s0.insert + text.slice(pos);
    onText(next);
    requestAnimationFrame(() => {
      const p2 = (before + s0.insert).length;
      ref.current?.setSelectionRange(p2, p2);
    });
  };
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  React.useLayoutEffect(() => setRect(ref.current?.getBoundingClientRect() ?? null), [isFormula]);
  return (
    <>
      <input
        ref={ref}
        autoFocus
        data-noselect={typed ? "1" : undefined}
        className={`h-full w-full border-none bg-transparent p-0 outline-none ${alignLeft || isFormula ? "text-left" : "text-right"}`}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onBlur={() => onCommit(0, 0)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (sugg.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPick((p) => (p + (e.key === "ArrowDown" ? 1 : sugg.length - 1)) % sugg.length);
            return;
          }
          if (sugg.length && e.key === "Tab") {
            e.preventDefault();
            accept(pick);
            return;
          }
          if (e.key === "Enter") (e.preventDefault(), onCommit(e.shiftKey ? -1 : 1, 0));
          else if (e.key === "Tab") (e.preventDefault(), onCommit(0, e.shiftKey ? -1 : 1));
          else if (e.key === "ArrowUp" && !isFormula) (e.preventDefault(), onCommit(-1, 0));
          else if (e.key === "ArrowDown" && !isFormula) (e.preventDefault(), onCommit(1, 0));
          else if (e.key === "Escape") onCancel();
        }}
      />
      {isFormula && rect && (
        <div
          className="fixed z-50 min-w-[260px] max-w-[420px] overflow-hidden rounded-md border border-[#b8c4d2] bg-white text-left text-[11.5px] shadow-xl"
          style={{ left: rect.left - 4, top: rect.bottom + 4 }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {sugg.map((s0, i) => (
            <div key={s0.label} className={`flex cursor-pointer items-baseline gap-2 px-2 py-1 ${i === pick ? "bg-sp-select" : "hover:bg-[#f0f4f9]"}`} onMouseEnter={() => setPick(i)} onClick={() => accept(i)}>
              <span className={`shrink-0 font-mono font-semibold ${s0.kind === "fn" ? "text-[#1a4f8b]" : "text-[#2e7d32]"}`}>{s0.label}</span>
              <span className="truncate text-[#607d8b]">{s0.detail}</span>
            </div>
          ))}
          <div className={`flex items-baseline gap-3 border-t border-[#e1e6ec] bg-[#f6f8fb] px-2 py-1 ${preview?.error && !sugg.length ? "text-[#c62828]" : "text-[#37474f]"}`}>
            <span className="flex-1">
            {preview == null || (preview.error && sugg.length)
              ? sugg.length
                ? ""
                : "Type a formula: =A*2 · =A5+B5 · =AVERAGE(A1:A5) · =IF(A>10, 1, 0)"
              : preview.error
                ? `${preview.error} ${preview.message ?? ""}`
                : `= ${preview.value == null ? "(blank)" : fmtCell(Number(preview.value.toPrecision(8)))}`}
            </span>
            {sugg.length > 0 && <span className="shrink-0 text-[10.5px] text-[#8a97a6]">↑↓ choose · Tab insert</span>}
          </div>
        </div>
      )}
    </>
  );
}
