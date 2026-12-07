import React from "react";
import { ChevronDown, ChevronRight, Plus, Trash2, BarChart3, FileText, LayoutPanelTop, Sigma, LayoutGrid } from "lucide-react";
import { useStore, deleteSheet } from "../store/project";
import type { DataTable, GraphSpec, Selection, SelectionType } from "../types";
import type { ResultSheet } from "../lib/analyses";
import { GraphView } from "../graph/GraphView";
import { isComposingKey, TableIcon } from "./common";
import { addGraphFor, addInfo, addLayout, confirmDeleteSheet, copyGraphics, createLayoutWith, duplicateSheet, resultsForTable, sheetOrder } from "../lib/actions";
import { registerPendingEdit } from "../lib/editing";

const sameSheet = (a: Selection, b: Selection) => a.type === b.type && a.id === b.id;

/**
 * The sheet to open after `gone` (the open sheet) was deleted: the next sheet in
 * navigator order that still exists, else the previous one, else any sheet.
 */
export function neighbourAfterDelete(before: Selection[], gone: Selection, after: Selection[]): Selection | null {
  const alive = (s: Selection) => after.some((x) => sameSheet(x, s));
  const i = before.findIndex((s) => sameSheet(s, gone));
  if (i >= 0) {
    for (let k = i + 1; k < before.length; k++) if (alive(before[k])) return before[k];
    for (let k = i - 1; k >= 0; k--) if (alive(before[k])) return before[k];
  }
  return after[0] ?? null;
}

/** Delete a sheet; if the open sheet disappears with it, open a neighbouring one instead of a blank page. */
function deleteSheetAndReselect(sel: Selection) {
  const st = useStore.getState();
  const before = sheetOrder();
  const open = st.selection;
  st.apply((d) => deleteSheet(d, sel));
  const after = sheetOrder();
  if (open && !after.some((s) => sameSheet(s, open))) st.select(neighbourAfterDelete(before, open, after));
}

/** Small rendering of a graph for the navigator's thumbnail gallery. */
const Thumb = React.memo(function Thumb({ graph, table, results, selected, onClick, onContext }: { graph: GraphSpec; table: DataTable; results: ResultSheet[]; selected: boolean; onClick: (e: React.MouseEvent) => void; onContext: (e: React.MouseEvent) => void }) {
  return (
    <button className={`flex flex-col items-center rounded border p-1 text-[10.5px] ${selected ? "border-[#1a73e8] bg-sp-select" : "border-transparent hover:border-sp-border hover:bg-white"}`} onClick={onClick} onContextMenu={onContext} title={graph.name}>
      <svg width={88} height={66} className="keep-light rounded-sm bg-white shadow-[0_0_0_1px_#dde3ea]">
        <GraphView graph={graph} table={table} results={results} nested={{ x: 2, y: 2, width: 84, height: 62 }} idSuffix="-thumb" />
      </svg>
      <span className="mt-0.5 w-[88px] truncate text-center text-[#37474f]">{graph.name}</span>
    </button>
  );
});

type NavMenu = { x: number; y: number; sel: Selection; label: string; startRename: () => void };
const NavMenuCtx = React.createContext<(m: NavMenu) => void>(() => {});

/** Click on a graph: plain = open; ⇧/⌘ = add to / remove from the multi-selection. */
function clickGraph(id: string, e: React.MouseEvent) {
  const st = useStore.getState();
  const { selection, graphMulti, project } = st;
  if (e.shiftKey || e.metaKey) {
    const base = graphMulti.length ? graphMulti : selection?.type === "graph" ? [selection.id] : [];
    if (e.shiftKey && base.length) {
      // range from the last-clicked graph
      const ids = project.graphs.map((g) => g.id);
      const a = ids.indexOf(base[base.length - 1]);
      const b = ids.indexOf(id);
      const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      st.setGraphMulti([...new Set([...base, ...range.filter((x) => x !== base[base.length - 1]), id])]);
    } else st.setGraphMulti(base.includes(id) ? base.filter((x) => x !== id) : [...base, id]);
    if (selection?.type !== "graph") st.select({ type: "graph", id });
    return;
  }
  st.setGraphMulti([]);
  st.select({ type: "graph", id });
}

function Item({ sel, label, icon, sub }: { sel: Selection; label: string; icon: React.ReactNode; sub?: string }) {
  const selection = useStore((s) => s.selection);
  const multi = useStore((s) => s.graphMulti);
  const openMenu = React.useContext(NavMenuCtx);
  const isSel = (selection?.type === sel.type && selection.id === sel.id && !(sel.type === "graph" && multi.length > 1)) || (sel.type === "graph" && multi.includes(sel.id));
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(label);
  const { apply, select } = useStore.getState();
  const rename = (name: string) => {
    const n = name.trim();
    if (!n || n === label) return;
    apply((d) => {
      const lists: Record<SelectionType, Array<{ id: string; name: string }>> = { table: d.tables, info: d.infos, analysis: d.analyses, graph: d.graphs, layout: d.layouts };
      const it = lists[sel.type].find((x) => x.id === sel.id);
      if (it) it.name = n;
    });
  };
  // Save, Quit and sheet switches commit a rename that is still being typed.
  const textRef = React.useRef(text);
  textRef.current = text;
  const renameRef = React.useRef(rename);
  renameRef.current = rename;
  const finish = React.useRef(false);
  const commitRename = () => {
    if (finish.current) return;
    finish.current = true;
    renameRef.current(textRef.current);
    setEditing(false);
  };
  React.useEffect(() => {
    if (!editing) return;
    finish.current = false;
    return registerPendingEdit(commitRename);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!isSel) return;
    const h = (e: Event) => {
      if ((e as CustomEvent<string>).detail === "renameSheet") {
        setText(label);
        setEditing(true);
      }
    };
    window.addEventListener("sp-command", h);
    return () => window.removeEventListener("sp-command", h);
  }, [isSel, label]);
  return (
    <div
      className={`nav-item group ${isSel ? "selected" : ""}`}
      onClick={(e) => (sel.type === "graph" ? clickGraph(sel.id, e) : (useStore.getState().setGraphMulti([]), select(sel)))}
      onDoubleClick={() => (setText(label), setEditing(true))}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ x: e.clientX, y: e.clientY, sel, label, startRename: () => (setText(label), setEditing(true)) });
      }}
      title={sub ? `${label}\n${sub}` : label}
    >
      {icon}
      {editing ? (
        <input
          autoFocus
          className="insp-input h-[18px] flex-1"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (isComposingKey(e)) return; // Enter confirms the input method's text, not the name
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") ((finish.current = true), setEditing(false));
          }}
        />
      ) : (
        <span className="flex-1 truncate">{label}</span>
      )}
      <button
        className="invisible rounded p-0.5 text-[#7a8796] hover:bg-white hover:text-red-600 group-hover:visible"
        title="Delete"
        aria-label={`Delete ${label}`}
        onClick={(e) => {
          e.stopPropagation();
          confirmDeleteSheet(sel, label).then((ok) => ok && deleteSheetAndReselect(sel));
        }}
      >
        <Trash2 size={12} />
      </button>
    </div>
  );
}

/** How to use the navigator (shown as its tooltip). */
const NAV_HINT = "Double-click to rename · ⇧/⌘-click graphs to select several · right-click for more";

function Folder({ title, count, onAdd, children, addTitle, extra }: { title: string; count: number; onAdd?: () => void; children: React.ReactNode; addTitle?: string; extra?: React.ReactNode }) {
  const [open, setOpen] = React.useState(true);
  return (
    <div className="mb-1">
      <div className="nav-folder">
        <button onClick={() => setOpen(!open)} className="flex flex-1 items-center gap-1 text-left" aria-expanded={open}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {title}
          <span className="ml-1.5 rounded-full bg-[#dfe6ee] px-1.5 text-[10px] font-medium leading-[15px] text-[#5d6d7e]" aria-label={`${count} ${count === 1 ? "item" : "items"}`}>
            {count}
          </span>
        </button>
        {extra}
        {onAdd && (
          <button className="rounded p-0.5 text-[#4f6479] hover:bg-white" onClick={onAdd} title={addTitle ?? `New ${title}`} aria-label={addTitle ?? `New ${title}`}>
            <Plus size={13} />
          </button>
        )}
      </div>
      {open && children}
    </div>
  );
}

export function Navigator() {
  const p = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const multi = useStore((s) => s.graphMulti);
  const { setDialog } = useStore.getState();
  const [menu, setMenu] = React.useState<NavMenu | null>(null);
  const [thumbs, setThumbs] = React.useState(() => localStorage.getItem("finch.navThumbs") === "1");
  const toggleThumbs = () =>
    setThumbs((v) => {
      localStorage.setItem("finch.navThumbs", v ? "0" : "1");
      return !v;
    });
  const resultsByTable = React.useMemo(() => {
    if (!thumbs) return new Map<string, ResultSheet[]>();
    return new Map(p.tables.map((t) => [t.id, resultsForTable(p, t.id)]));
  }, [p, thumbs]);
  const currentTableId =
    selection?.type === "table" ? selection.id : selection?.type === "graph" ? p.graphs.find((g) => g.id === selection.id)?.tableId : p.tables[0]?.id;

  const multiValid = multi.filter((id) => p.graphs.some((g) => g.id === id));
  return (
    <NavMenuCtx.Provider value={setMenu}>
    <div className="flex h-full w-[220px] shrink-0 flex-col border-r border-sp-border bg-[#f4f7fa]" title={NAV_HINT}>
      <div className="flex items-baseline gap-1.5 border-b border-sp-border bg-[#e9eef5] px-3 py-1.5" title={`${p.name}\n${NAV_HINT}`}>
        <span className="shrink-0 text-[9.5px] font-semibold uppercase tracking-wide text-[#7a8796]">Project</span>
        <span className="truncate text-[12px] font-semibold text-[#1d3557]">{p.name}</span>
      </div>
      <div className="flex-1 overflow-y-auto py-1">
        <Folder title="Data" count={p.tables.length} onAdd={() => setDialog({ kind: "welcome" })}>
          {p.tables.map((t) => (
            <Item key={t.id} sel={{ type: "table", id: t.id }} label={t.name} icon={<TableIcon kind={t.kind} />} />
          ))}
        </Folder>
        <Folder title="Notes" count={p.infos.length} onAdd={addInfo}>
          {p.infos.map((i) => (
            <Item key={i.id} sel={{ type: "info", id: i.id }} label={i.name} icon={<FileText size={14} className="text-[#607d8b]" />} />
          ))}
        </Folder>
        <Folder title="Results" count={p.analyses.length} onAdd={currentTableId ? () => setDialog({ kind: "analyze", tableId: currentTableId }) : undefined} addTitle="Analyze data">
          {p.analyses.map((a) => (
            <Item key={a.id} sel={{ type: "analysis", id: a.id }} label={a.name} sub={`Linked to ${p.tables.find((t) => t.id === a.tableId)?.name ?? "?"}`} icon={<Sigma size={14} className="text-[#b26a00]" />} />
          ))}
        </Folder>
        <Folder
          title="Graphs"
          count={p.graphs.length}
          onAdd={currentTableId ? () => addGraphFor(currentTableId) : undefined}
          addTitle="New graph of the current table"
          extra={
            <button className={`rounded p-0.5 hover:bg-white ${thumbs ? "text-[#1a73e8]" : "text-[#4f6479]"}`} onClick={toggleThumbs} title={thumbs ? "Show graphs as a list" : "Show graph thumbnails"} aria-label={thumbs ? "Show graphs as a list" : "Show graph thumbnails"} aria-pressed={thumbs}>
              <LayoutGrid size={13} />
            </button>
          }
        >
          {thumbs ? (
            <div className="grid grid-cols-2 gap-1 px-2 py-1">
              {p.graphs.map((g) => {
                const t = p.tables.find((x) => x.id === g.tableId);
                return t ? (
                  <Thumb
                    key={g.id}
                    graph={g}
                    table={t}
                    results={resultsByTable.get(t.id) ?? []}
                    selected={multi.length > 1 ? multi.includes(g.id) : selection?.type === "graph" && selection.id === g.id}
                    onClick={(e) => clickGraph(g.id, e)}
                    onContext={(e) => {
                      e.preventDefault();
                      setMenu({ x: e.clientX, y: e.clientY, sel: { type: "graph", id: g.id }, label: g.name, startRename: () => useStore.getState().select({ type: "graph", id: g.id }) });
                    }}
                  />
                ) : null;
              })}
            </div>
          ) : (
            p.graphs.map((g) => (
              <Item key={g.id} sel={{ type: "graph", id: g.id }} label={g.name} sub={`Linked to ${p.tables.find((t) => t.id === g.tableId)?.name ?? "?"}`} icon={<BarChart3 size={14} className="text-[#1f5fa8]" />} />
            ))
          )}
        </Folder>
        <Folder title="Layouts" count={p.layouts.length} onAdd={addLayout}>
          {p.layouts.map((l) => (
            <Item key={l.id} sel={{ type: "layout", id: l.id }} label={l.name} icon={<LayoutPanelTop size={14} className="text-[#6a1b9a]" />} />
          ))}
        </Folder>
      </div>
      {multiValid.length > 1 ? (
        <div className="border-t border-sp-border bg-[#e8f0fb] px-2 py-1.5 text-[11px]">
          <div className="mb-1 flex items-center font-semibold text-[#1d3557]">
            {multiValid.length} graphs selected
            <button className="ml-auto font-normal text-[#1a73e8] hover:underline" onClick={() => useStore.getState().setGraphMulti([])}>
              Clear
            </button>
          </div>
          <div className="flex gap-1">
            <button className="btn flex-1 !px-1" onClick={() => setDialog({ kind: "uniform", graphIds: multiValid, sourceId: multiValid[0] })} title="Copy size, fonts, axes, colors… from one graph to the others">
              Make uniform…
            </button>
            <button className="btn flex-1 !px-1" onClick={() => setDialog({ kind: "layoutGraphs", preselect: multiValid })}>
              New layout…
            </button>
          </div>
        </div>
      ) : null}
      {menu && <NavContextMenu menu={menu} multi={multiValid} onClose={() => setMenu(null)} />}
    </div>
    </NavMenuCtx.Provider>
  );
}

function NavContextMenu({ menu, multi, onClose }: { menu: NavMenu; multi: string[]; onClose: () => void }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  const st = useStore.getState();
  const { sel, label } = menu;
  const p = st.project;
  const tableId = sel.type === "table" ? sel.id : sel.type === "graph" ? p.graphs.find((g) => g.id === sel.id)?.tableId : sel.type === "analysis" ? p.analyses.find((a) => a.id === sel.id)?.tableId : undefined;
  const graphs = sel.type === "graph" ? (multi.includes(sel.id) && multi.length > 1 ? multi : [sel.id]) : [];
  type It = { label: string; act: () => void; danger?: boolean } | { sep: true };
  const items: It[] = [
    { label: "Open", act: () => st.select(sel) },
    { label: "Rename", act: () => (st.select(sel), menu.startRename()) },
    { label: "Duplicate", act: () => duplicateSheet(sel) },
  ];
  if (sel.type === "graph") {
    items.push(
      { sep: true },
      { label: "Copy graph (for PowerPoint / Affinity)", act: () => (st.select(sel), setTimeout(() => copyGraphics(), 0)) },
      { label: graphs.length > 1 ? `New layout with these ${graphs.length} graphs` : "New layout with this graph", act: () => createLayoutWith(graphs) },
      ...p.layouts.slice(0, 6).map((l) => ({ label: `Add to “${l.name}”`, act: () => createLayoutWith(graphs, l.id) })),
      { label: graphs.length > 1 ? "Make these graphs uniform…" : "Make other graphs match this one…", act: () => st.setDialog({ kind: "uniform", graphIds: graphs.length > 1 ? graphs : p.graphs.map((g) => g.id), sourceId: sel.id }) },
    );
  }
  if (tableId && (sel.type === "table" || sel.type === "graph")) {
    items.push({ sep: true }, { label: "New graph of this data", act: () => addGraphFor(tableId) }, { label: "Analyze this data…", act: () => st.setDialog({ kind: "analyze", tableId }) });
  }
  items.push({ sep: true }, {
    label: "Delete",
    danger: true,
    act: () => {
      confirmDeleteSheet(sel, label).then((ok) => ok && deleteSheetAndReselect(sel));
    },
  });
  return (
    <div ref={ref} className="fixed z-[70] min-w-[220px] rounded-md border border-[#b8c4d2] bg-white py-1 text-[12px] shadow-xl" style={{ left: menu.x, top: Math.min(menu.y, window.innerHeight - 24 * items.length - 20) }}>
      {items.map((it, i) =>
        "sep" in it ? (
          <div key={i} className="my-1 h-px bg-[#e1e6ec]" />
        ) : (
          <button
            key={i}
            className={`block w-full px-3 py-1 text-left hover:bg-sp-select ${it.danger ? "text-red-700" : ""}`}
            onClick={() => {
              onClose();
              it.act();
            }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
