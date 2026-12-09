import { describe, expect, it } from "vitest";
import { changeLog, describeChanges, flushChanges, logRows, resetLog } from "../../lib/changeLog";
import { useStore } from "../../store/project";
import { buildSample } from "../../lib/samples";
import { parseProjectWithWarnings, serializeProject } from "../../lib/io";

describe("change history", () => {
  it("describes value edits with old and new values, exclusions, options and new sheets", () => {
    const a = buildSample("groups");
    const b = structuredClone(a);
    const t = b.tables[0];
    t.datasets[1].values[0][2] = 999;
    t.excluded.push("0:0:4");
    b.analyses[2].options = { ...b.analyses[2].options, postHoc: "tukey" };
    b.graphs.push({ ...structuredClone(b.graphs[0]), id: "g-new", name: "Copy" });
    const c = describeChanges(a, b);
    const vals = c.find((e) => /Changed 1 value/.test(e.what))!;
    expect(vals.what).toBe(`Changed 1 value in “${t.name}”`);
    expect(vals.details).toEqual([`B row 3: ${a.tables[0].datasets[1].values[0][2]} → 999`]);
    expect(c.find((e) => /Excluded 1 value/.test(e.what))!.details).toEqual([`A row 5 (${t.datasets[0].values[0][4]})`]);
    expect(c.find((e) => e.kind === "analysis")!.details!.some((d) => /^postHoc: .* → tukey$/.test(d))).toBe(true);
    expect(c.some((e) => e.what === "Added graph “Copy”")).toBe(true);
    expect(describeChanges(a, structuredClone(a))).toEqual([]);
  });

  it("records edits in the store, keeps undo as its own entry, and is saved with the file", () => {
    useStore.getState().load(buildSample("groups"));
    expect(changeLog()).toEqual([]);
    const id = useStore.getState().project.tables[0].id;
    // a burst of typing in one cell becomes one entry
    for (const v of [1, 12, 123]) useStore.getState().apply((d) => void (d.tables.find((x) => x.id === id)!.datasets[0].values[0][0] = v), "cell");
    flushChanges();
    expect(changeLog().map((e) => e.what)).toEqual([`Changed 1 value in “Tumor volume”`]);
    expect(changeLog()[0].details![0]).toMatch(/^A row 1: 547 → 123$/);
    useStore.getState().undo();
    expect(changeLog().map((e) => e.what)[1]).toBe(`Undo: Changed 1 value in “Tumor volume”`);
    expect(changeLog()[1].details![0]).toBe("A row 1: 123 → 547");
    // saved and read back; a reopened project starts its log from the file
    const text = serializeProject(useStore.getState().project, changeLog());
    const back = parseProjectWithWarnings(text).project;
    expect(back.history!.map((e) => e.what)).toEqual(changeLog().map((e) => e.what));
    useStore.getState().load(back, "/x/Three groups.finch");
    expect(changeLog().map((e) => e.what).slice(-1)).toEqual(["Opened Three groups.finch"]);
    expect(useStore.getState().project.history).toBeUndefined();
    expect(logRows(changeLog())[0]).toEqual(["Time", "Kind", "Change", "Details"]);
    resetLog([]);
  });

  it("drops damaged entries when reading a file", () => {
    const p = buildSample("groups");
    const obj = JSON.parse(serializeProject(p, [{ time: 1, kind: "data", what: "ok" }]));
    obj.history.push({ time: "x", what: "bad" }, { time: 2, kind: "weird", what: "fixed kind", details: ["a", 3] });
    const back = parseProjectWithWarnings(JSON.stringify(obj)).project;
    expect(back.history).toEqual([
      { time: 1, kind: "data", what: "ok" },
      { time: 2, kind: "project", what: "fixed kind", details: ["a"] },
    ]);
  });
});
