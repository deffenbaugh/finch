/**
 * Settings of the items selected on a layout page (shown in the inspector, so the page itself never moves).
 * With several items selected, style changes apply to every selected item they fit.
 */
import React from "react";
import { FlipVertical2, Repeat, Trash2 } from "lucide-react";
import { useStore } from "../store/project";
import type { LayoutContent, LayoutPanel, LayoutShapeKind, LayoutSpec, Project } from "../types";
import { Check, NumberInput, Select, useRowLabel } from "./common";
import { ColorButton } from "./ColorPicker";
import { CLOSED_SHAPES, LINEAR_SHAPES, SHAPE_LABEL } from "../lib/layoutGeometry";
import { pageCount } from "./LayoutPage";
import { runAnalysis } from "../lib/analyses";
import { movePanelsToPage } from "../lib/dataActions";

type ShapeC = Extract<LayoutContent, { kind: "shape" }>;
type FontC = Extract<LayoutContent, { fontSize: number }>;

const FONTS = ["Arial", "Helvetica", "Times New Roman", "Georgia", "Courier New", "Verdana"];
const DASHES = [
  { value: "solid", label: "Solid" },
  { value: "dash", label: "Dashed" },
  { value: "longdash", label: "Long dashes" },
  { value: "dot", label: "Dotted" },
  { value: "dashdot", label: "Dash-dot" },
] as const;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const { ref, labelId } = useRowLabel();
  return (
    <div className="insp-row" ref={ref}>
      <label id={labelId}>{label}</label>
      {children}
    </div>
  );
}

/** Shapes a selected shape may be switched to (lines stay lines, boxes stay boxes). */
const shapeFamily = (s: LayoutShapeKind): LayoutShapeKind[] => (LINEAR_SHAPES.includes(s) ? LINEAR_SHAPES : (Object.keys(SHAPE_LABEL) as LayoutShapeKind[]).filter((k) => !LINEAR_SHAPES.includes(k)));

function sectionTitles(project: Project, analysisId: string): string[] {
  const a = project.analyses.find((x) => x.id === analysisId);
  const t = a && project.tables.find((x) => x.id === a.tableId);
  if (!a || !t) return [];
  try {
    return runAnalysis(a, t).sections.map((s) => s.title);
  } catch {
    return [];
  }
}

export function LayoutItemPanel({ layout, selected, onSelect, heading, description }: { layout: LayoutSpec; selected: string[]; onSelect: (ids: string[]) => void; heading: string; description: string }) {
  const apply = useStore((s) => s.apply);
  const project = useStore((s) => s.project);
  const items = selected.map((id) => layout.panels.find((p) => p.id === id)).filter((p): p is LayoutPanel => !!p);
  if (!items.length) return null;
  const one = items.length === 1 ? items[0] : null;
  const shapes = items.filter((p) => p.content?.kind === "shape") as Array<LayoutPanel & { content: ShapeC }>;
  const fonts = items.filter((p) => p.content && p.content.kind !== "shape") as Array<LayoutPanel & { content: FontC }>;
  const s0 = shapes[0]?.content;
  const f0 = fonts[0]?.content;
  const key = selected.join(",");

  /** Change the content of every selected item `fits` accepts. */
  const patch = (fits: (c: LayoutContent) => boolean, p: (c: LayoutContent) => Partial<LayoutContent>, what: string) =>
    apply((d) => {
      const l = d.layouts.find((x) => x.id === layout.id)!;
      l.panels.forEach((pn) => {
        if (selected.includes(pn.id) && pn.content && fits(pn.content)) pn.content = { ...pn.content, ...p(pn.content) } as LayoutContent;
      });
    }, `items-${key}-${what}`);
  const setShape = (p: Partial<ShapeC> | ((c: ShapeC) => Partial<ShapeC>), what: string) => patch((c) => c.kind === "shape", (c) => (typeof p === "function" ? p(c as ShapeC) : p), what);
  const setFont = (p: Partial<FontC>, what: string) => patch((c) => c.kind !== "shape", () => p, what);

  const allLinear = shapes.length > 0 && shapes.every((p) => LINEAR_SHAPES.includes(p.content.shape));
  const anyClosed = shapes.some((p) => CLOSED_SHAPES.includes(p.content.shape));
  const sameFamily = shapes.length > 0 && shapes.every((p) => LINEAR_SHAPES.includes(p.content.shape) === LINEAR_SHAPES.includes(s0!.shape));
  const sameShape = shapes.every((p) => p.content.shape === s0?.shape);
  const canTurn = shapes.some((p) => ["triangle", "bracket", "brace"].includes(p.content.shape));
  const closedFill = shapes.find((p) => CLOSED_SHAPES.includes(p.content.shape))?.content;
  const nPages = pageCount(layout);
  const pageOf = one ? (one.page ?? 0) : items.every((p) => (p.page ?? 0) === (items[0].page ?? 0)) ? (items[0].page ?? 0) : -1;

  return (
    <>
      <div className="insp-section">
        <div className="insp-title">{heading}</div>
        <div className="mb-1 truncate text-[11.5px]" title={description}>
          {description}
        </div>
        {one && (
          <>
            {(["x", "y", "w", "h"] as const).map((k) => (
              <Row key={k} label={{ x: "Left (pt)", y: "Top (pt)", w: "Width (pt)", h: "Height (pt)" }[k]}>
                <NumberInput
                  value={Math.round(one[k] * 10) / 10}
                  onChange={(v) => apply((d) => void (d.layouts.find((l) => l.id === layout.id)!.panels.find((p) => p.id === one.id)![k] = k === "w" || k === "h" ? Math.max(0.01, v) : v), `pn-${one.id}-${k}`)}
                  width={70}
                />
              </Row>
            ))}
          </>
        )}
        <Row label="Page">
          <Select
            value={pageOf}
            onChange={(v) => movePanelsToPage(layout.id, selected, v === -1 ? pageOf : v)}
            options={[
              ...(pageOf === -1 ? [{ value: -1, label: "Several pages" }] : []),
              ...Array.from({ length: nPages }, (_, i) => ({ value: i, label: `Page ${i + 1}` })),
              { value: nPages, label: "New page at the end" },
            ]}
            width={150}
          />
        </Row>
      </div>

      {s0 && (
        <div className="insp-section">
          <div className="insp-title">{shapes.length === items.length ? "Shape" : `Shapes (${shapes.length})`}</div>
          {sameFamily && (
            <Row label="Kind">
              <Select<LayoutShapeKind | "">
                value={sameShape ? s0.shape : ""}
                onChange={(v) => v && setShape({ shape: v }, "shape")}
                options={[...(sameShape ? [] : [{ value: "" as const, label: "Mixed" }]), ...shapeFamily(s0.shape).map((k) => ({ value: k, label: SHAPE_LABEL[k] }))]}
                width={150}
              />
            </Row>
          )}
          <Row label="Line color">
            <ColorButton value={s0.color} onChange={(c) => setShape({ color: c }, "color")} />
          </Row>
          <Row label="Line width (pt)">
            <NumberInput value={s0.width} step={0.25} min={0.25} max={20} onChange={(v) => setShape({ width: v }, "width")} width={70} />
          </Row>
          <Row label="Line style">
            <Select value={s0.dash} onChange={(v) => setShape({ dash: v }, "dash")} options={DASHES.map((d) => ({ ...d }))} width={130} />
          </Row>
          {anyClosed && closedFill && (
            <>
              <Row label="Fill">
                <ColorButton value={closedFill.fill} allowNone onChange={(c) => patch((c2) => c2.kind === "shape" && CLOSED_SHAPES.includes(c2.shape), () => ({ fill: c }), "fill")} />
              </Row>
              {closedFill.fill !== "none" && (
                <Row label="Fill opacity (%)">
                  <NumberInput
                    value={Math.round((closedFill.fillOpacity ?? 1) * 100)}
                    min={0}
                    max={100}
                    step={5}
                    onChange={(v) => patch((c2) => c2.kind === "shape" && CLOSED_SHAPES.includes(c2.shape), () => ({ fillOpacity: v / 100 }), "opacity")}
                    width={70}
                  />
                </Row>
              )}
            </>
          )}
          {shapes.some((p) => p.content.shape === "roundRect") && (
            <Row label="Corner radius (pt)">
              <NumberInput
                value={Math.round((shapes.find((p) => p.content.shape === "roundRect")!.content.radius ?? Math.min(one?.w ?? 80, one?.h ?? 80) * 0.15) * 10) / 10}
                min={0}
                onChange={(v) => patch((c) => c.kind === "shape" && c.shape === "roundRect", () => ({ radius: v }), "radius")}
                width={70}
              />
            </Row>
          )}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {allLinear && (
              <button className="btn h-[24px] !px-2 text-[11px]" title="Swap the two ends (the arrowhead moves to the other end)" onClick={() => setShape((c) => ({ reverse: !c.reverse }), "reverse")}>
                <Repeat size={13} className="mr-1 inline" />
                Swap ends
              </button>
            )}
            {(allLinear || canTurn) && (
              <button
                className="btn h-[24px] !px-2 text-[11px]"
                title={allLinear ? "Mirror the line top to bottom" : "Turn the shape upside down"}
                onClick={() => patch((c) => c.kind === "shape" && (LINEAR_SHAPES.includes(c.shape) || ["triangle", "bracket", "brace"].includes(c.shape)), (c) => ({ flip: !(c as ShapeC).flip }), "flip")}
              >
                <FlipVertical2 size={13} className="mr-1 inline" />
                {allLinear ? "Mirror" : "Upside down"}
              </button>
            )}
          </div>
        </div>
      )}

      {f0 && (
        <div className="insp-section">
          <div className="insp-title">{fonts.length === items.length ? "Text" : `Text (${fonts.length} items)`}</div>
          {one?.content?.kind === "text" && (
            <textarea
              key={one.id}
              className="mb-1 h-[64px] w-full resize-y rounded border border-[#bcc7d4] p-1 text-[12px]"
              aria-label="Text"
              value={one.content.text}
              onChange={(e) => setFont({ text: e.target.value } as Partial<FontC>, "text")}
            />
          )}
          <Row label="Font">
            <Select value={FONTS.includes(f0.fontFamily) ? f0.fontFamily : "Arial"} onChange={(v) => setFont({ fontFamily: v }, "font")} options={FONTS.map((x) => ({ value: x, label: x }))} width={140} />
          </Row>
          <Row label="Size (pt)">
            <NumberInput value={f0.fontSize} min={4} max={96} step={0.5} onChange={(v) => setFont({ fontSize: v }, "size")} width={70} />
          </Row>
          <Row label="Color">
            <ColorButton value={f0.color} onChange={(c) => setFont({ color: c }, "color")} />
          </Row>
          <div className="flex gap-3">
            <Check label="Bold" checked={!!f0.bold} onChange={(v) => setFont({ bold: v }, "bold")} />
            <Check label="Italic" checked={!!f0.italic} onChange={(v) => setFont({ italic: v }, "italic")} />
          </div>
          {f0.kind === "text" && (
            <>
              <Row label="Alignment">
                <Select
                  value={f0.align}
                  onChange={(v) => patch((c) => c.kind === "text", () => ({ align: v }), "align")}
                  options={[
                    { value: "start", label: "Left" },
                    { value: "middle", label: "Center" },
                    { value: "end", label: "Right" },
                  ]}
                  width={100}
                />
              </Row>
              <Check label="Frame around the text" checked={f0.box} onChange={(v) => patch((c) => c.kind === "text", () => ({ box: v }), "box")} />
            </>
          )}
          {one?.content?.kind === "results" && (
            <Row label="Show">
              <Select
                value={one.content.section ?? -1}
                onChange={(v) => setFont({ section: v } as Partial<FontC>, "section")}
                options={[{ value: -1, label: "All sections" }, ...sectionTitles(project, one.content.analysisId).map((t, i) => ({ value: i, label: t }))]}
                width={160}
              />
            </Row>
          )}
        </div>
      )}

      <div className="insp-section">
        <button
          className="btn w-full"
          onClick={() => {
            apply((d) => {
              const l = d.layouts.find((x) => x.id === layout.id)!;
              l.panels = l.panels.filter((p) => !selected.includes(p.id));
            });
            onSelect([]);
          }}
        >
          <Trash2 size={13} className="mr-1 inline" />
          {items.length === 1 ? `Remove ${one?.content ? "item" : "graph"} from page` : `Remove ${items.length} items from page`}
        </button>
      </div>
    </>
  );
}

