import { describe, expect, it } from "vitest";
import { checkFigure, figureFacts, fitFormat, JOURNALS, targetTextPt } from "../../lib/journals";
import { graphPicture } from "../../lib/dataActions";
import { buildSample } from "../../lib/samples";
import { svgSize } from "../../lib/export";
import type { GraphFormat } from "../../types";

const spec = (id: string) => JOURNALS.find((j) => j.id === id)!;

describe("journal figure check", () => {
  it("measures text and lines at the final printed size", () => {
    const p = buildSample("groups");
    const svg = graphPicture(p, p.graphs[0].id)!.svg;
    const asDrawn = figureFacts(svg, null);
    const half = figureFacts(svg, asDrawn.widthMm / 2);
    expect(half.widthMm).toBeCloseTo(asDrawn.widthMm / 2, 6);
    expect(Math.min(...half.fontPts)).toBeCloseTo(Math.min(...asDrawn.fontPts) / 2, 6);
    expect(Math.min(...half.linePts)).toBeCloseTo(Math.min(...asDrawn.linePts) / 2, 6);
    expect(asDrawn.fonts).toEqual(["Arial"]);
  });

  it("flags text too large for Nature, an odd width and a PLOS resolution, and passes a fitted graph", () => {
    const p = buildSample("groups");
    const g = p.graphs[0];
    const svg = graphPicture(p, g.id)!.svg;
    const nature = spec("nature");
    const asDrawn = checkFigure(svg, nature, null, 300);
    expect(asDrawn.find((i) => /larger than 7 pt/.test(i.text))?.level).toBe("warning");
    expect(asDrawn.find((i) => /90\.3 mm wide: single column/.test(i.text))?.level).toBe("ok"); // drawn 255.9 pt = 90.3 mm
    expect(checkFigure(svg, nature, 100).find((i) => /not a standard Nature width/.test(i.text))?.level).toBe("warning");
    expect(checkFigure(svg, spec("plos"), 85, 1200).find((i) => /dpi/.test(i.text))?.level).toBe("warning");
    expect(checkFigure(svg, spec("pnas"), 87, 300).find((i) => /dpi/.test(i.text))?.level).toBe("problem");
    // fit: drawn at 89 mm with 6-pt body text, nothing left to fix
    const measure = (f: GraphFormat) => {
      const q = structuredClone(p);
      q.graphs[0].format = f;
      return svgSize(graphPicture(q, g.id)!.svg);
    };
    const f = fitFormat(g, 89, targetTextPt(nature), measure, nature.maxHeightMm, nature.maxFontPt);
    expect(f.fontSize).toBe(6);
    p.graphs[0].format = f;
    const fitted = graphPicture(p, g.id)!.svg;
    const issues = checkFigure(fitted, nature, null, 300);
    expect(issues.filter((i) => i.level !== "ok")).toEqual([]);
    expect(figureFacts(fitted, null).widthMm).toBeCloseTo(89, 0);
  });

  it("gives every journal widths inside its own limits", () => {
    for (const j of JOURNALS) {
      expect(j.widths.length).toBeGreaterThan(0);
      if (j.widthRange) for (const w of j.widths) expect(w.mm >= j.widthRange[0] && w.mm <= j.widthRange[1]).toBe(true);
      const t = targetTextPt(j);
      expect(t).toBeGreaterThanOrEqual(j.minFontPt);
      if (j.maxFontPt) expect(t).toBeLessThanOrEqual(j.maxFontPt);
    }
  });
});
