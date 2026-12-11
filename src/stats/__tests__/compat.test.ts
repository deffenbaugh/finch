/**
 * Every released version's project files open in this version: the tutorial projects as each release saved
 * them (old-files/finch-<version>.json, written by that release's own code) load without warnings, keep their
 * data, sheets and graphs, draw every graph and run every analysis, and survive a save and reopen.
 */
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseProjectWithWarnings, serializeProject } from "../../lib/io";
import { resultsWithIds, runAnalysis } from "../../lib/analyses";
import { GraphView } from "../../graph/GraphView";

type Saved = { version: string; files: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const releases = Object.values(import.meta.glob("./old-files/*.json", { eager: true, import: "default" }) as Record<string, Saved>);

describe("project files from every release open", () => {
  it("has files from the releases", () => expect(releases.length).toBeGreaterThanOrEqual(6));
  for (const { version, files } of releases) {
    describe(version, () => {
      for (const [id, saved] of Object.entries(files)) {
        it(`${id}: opens with its data, draws and analyzes`, () => {
          const { project: p, warnings } = parseProjectWithWarnings(JSON.stringify(saved));
          expect(warnings).toEqual([]);
          expect(p.tables.map((t) => t.name)).toEqual(saved.tables.map((t: any) => t.name));
          expect(p.graphs.length).toBe(saved.graphs.length);
          expect(p.analyses.length).toBe(saved.analyses.length);
          expect(p.layouts.length).toBe(saved.layouts.length);
          p.tables.forEach((t, i) => {
            expect(t.datasets.map((d) => d.values)).toEqual(saved.tables[i].datasets.map((d: any) => d.values));
            expect(t.x).toEqual(saved.tables[i].x);
          });
          for (const a of p.analyses) {
            const t = p.tables.find((x) => x.id === a.tableId);
            expect(runAnalysis(a, t).error ?? "", `${a.name}`).toBe("");
          }
          for (const g of p.graphs) {
            const t = p.tables.find((x) => x.id === g.tableId)!;
            const draw = (gg: typeof g) => renderToStaticMarkup(React.createElement(GraphView, { graph: gg, table: t, results: resultsWithIds(p.analyses, t) }));
            const svg = draw(g);
            expect(svg).toContain("<svg");
            expect(svg).not.toContain("NaN");
            // every significance bracket the release drew is still drawn (its P value is found in the results)
            const lines = (x: string) => (x.match(/<path d="M[\d.-]+,[\d.-]+V[\d.-]+H[\d.-]+V/g) ?? []).length;
            if (g.brackets.length) expect(lines(svg) - lines(draw({ ...g, brackets: [] })), g.name).toBe(g.brackets.length);
          }
          // saved again by this version and reopened: nothing changes
          const again = parseProjectWithWarnings(serializeProject(p));
          expect(again.warnings).toEqual([]);
          expect(JSON.parse(serializeProject(again.project))).toEqual(JSON.parse(serializeProject(p)));
        });
      }
    });
  }
});
