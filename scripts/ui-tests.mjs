#!/usr/bin/env node
/**
 * Automated click-through tests of the built app (dist/) in headless Google Chrome, driven over the Chrome
 * DevTools protocol with Node's built-in WebSocket: no extra packages.
 *
 *   npm run test:ui            (builds first)
 *   node scripts/ui-tests.mjs  (uses the existing dist/; FINCH_CHROME=<path> to choose the browser)
 *
 * Every scenario fails on an uncaught exception, a console error, or the app's "Something went wrong"
 * screen. Screenshots of failures go to ui-test-results/.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4179;
const DEBUG_PORT = 9339;
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = join(root, "ui-test-results");
const CHROME =
  process.env.FINCH_CHROME ??
  ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => existsSync(p));
const only = process.argv.slice(2);

if (!existsSync(join(root, "dist", "index.html"))) {
  console.error("dist/ is missing: run `npm run build` first (or `npm run test:ui`).");
  process.exit(2);
}
if (!CHROME) {
  console.error("Google Chrome was not found; set FINCH_CHROME to a Chrome or Chromium executable.");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- processes we start (and only those)

const children = [];
function start(cmd, args, opts = {}) {
  const c = spawn(cmd, args, { stdio: "ignore", ...opts });
  children.push(c);
  return c;
}
function stopAll() {
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
}
process.on("exit", stopAll);
process.on("SIGINT", () => process.exit(130));

async function waitFor(url, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${url}`);
}

// ---------------------------------------------------------------- a tiny DevTools-protocol client

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    this.problems = [];
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        if (msg.method === "Runtime.exceptionThrown") this.problems.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
        if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") this.problems.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
        // The "leave with unsaved changes?" prompt would block the next page load.
        if (msg.method === "Page.javascriptDialogOpening") this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
        for (const l of this.listeners) l(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`no answer to ${method} within 20 s`));
      }, 20000);
      this.pending.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
    });
  }
  once(method, ms = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((x) => x !== l);
        reject(new Error(`${method} did not happen within ${ms / 1000} s`));
      }, ms);
      const l = (m) => {
        if (m.method === method) {
          clearTimeout(timer);
          this.listeners = this.listeners.filter((x) => x !== l);
          resolve(m.params);
        }
      };
      this.listeners.push(l);
    });
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`in page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  async goto(query) {
    const loaded = this.once("Page.loadEventFired");
    loaded.catch(() => {}); // awaited below; never left unhandled if navigate fails first
    try {
      await this.send("Page.navigate", { url: `${BASE}?uitest=1&${query}` });
      await loaded;
    } catch (e) {
      throw new Error(`loading ?${query}: ${e.message}`);
    }
    await this.until("!!window.__finch", 8000);
    await sleep(250);
  }
  async until(expr, ms = 4000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await this.eval(`!!(${expr})`)) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for: ${expr}`);
  }
  /** Center of the first visible element matching a selector whose text includes `text`. */
  async locate(selector, text = "") {
    return this.eval(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.offsetParent !== null && (e.textContent || e.value || "").includes(${JSON.stringify(text)}));
      if (!els.length) return null;
      const r = els[0].getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  }
  async click(selector, text = "") {
    const p = await this.locate(selector, text);
    if (!p) throw new Error(`nothing to click: ${selector} "${text}"`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
    await sleep(120);
  }
  async key(key, modifiers = 0) {
    const codes = { Enter: 13, Escape: 27, Tab: 9, z: 90, ArrowDown: 40, End: 35 };
    const base = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: codes[key] ?? 0, modifiers };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await sleep(100);
  }
  async type(text) {
    // Real key presses (with text), so handlers that start editing on a keydown see them.
    for (const ch of text) {
      const base = { key: ch, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) };
      await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
      await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
      await sleep(30);
    }
    await sleep(80);
  }
  async screenshot(name) {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    mkdirSync(OUT, { recursive: true });
    const file = join(OUT, `${name.replace(/[^\w-]+/g, "_")}.png`);
    writeFileSync(file, Buffer.from(r.data, "base64"));
    return file;
  }
  async healthy(where) {
    const broken = await this.eval(`document.body.innerText.includes("Something went wrong")`);
    if (broken) this.problems.push(`error screen shown (${where})`);
    if (this.problems.length) {
      const p = this.problems.splice(0);
      throw new Error(`${where}: ${p.join(" | ")}`);
    }
  }
}

// ---------------------------------------------------------------- scenarios

const F = "window.__finch";
const st = `${F}.useStore.getState()`;
const modalOpen = `document.querySelector('[aria-modal="true"]')`;

const scenarios = {
  /** Every tutorial, every sheet in it. */
  async tutorials(page) {
    const ids = await (await page.goto("sample=groups"), page.eval(`${F}.SAMPLES.map((s) => s.id)`));
    for (const id of ids) {
      await page.goto(`sample=${id}`);
      const sheets = await page.eval(`(() => { const p = ${st}.project; return [...p.tables.map((x) => ["table", x.id]), ...p.analyses.map((x) => ["analysis", x.id]), ...p.graphs.map((x) => ["graph", x.id]), ...p.layouts.map((x) => ["layout", x.id]), ...p.infos.map((x) => ["info", x.id])]; })()`);
      for (const [type, sid] of sheets) {
        await page.eval(`${st}.select({ type: ${JSON.stringify(type)}, id: ${JSON.stringify(sid)} })`);
        await sleep(60);
        await page.healthy(`${id} ${type}`);
      }
    }
    return `${ids.length} tutorials`;
  },

  /** Every graph type each tutorial's first graph allows. */
  async graphKinds(page) {
    const ids = await (await page.goto("sample=groups"), page.eval(`${F}.SAMPLES.map((s) => s.id)`));
    let n = 0;
    for (const id of ids) {
      await page.goto(`sample=${id}&view=graph`);
      const kinds = await page.eval(`(() => { const p = ${st}.project; const g = p.graphs[0]; if (!g) return []; const t = p.tables.find((x) => x.id === g.tableId); return ${F}.allowedGraphKinds(t.kind, t.entryMode !== "replicates").map((k) => k.id); })()`);
      for (const k of kinds) {
        await page.eval(`(() => { const s = ${st}; const id = s.project.graphs[0].id; s.apply((d) => { d.graphs.find((g) => g.id === id).kind = ${JSON.stringify(k)}; }); })()`);
        await sleep(60);
        await page.healthy(`${id} graph kind ${k}`);
        n++;
      }
    }
    return `${n} graph types drawn`;
  },

  /** Every analysis, through the Analyze dialog with its default options, on every kind of tutorial table. */
  async analyses(page) {
    await page.goto("sample=groups");
    const ids = await page.eval(`${F}.SAMPLES.map((s) => s.id)`);
    const seen = new Set();
    let n = 0;
    for (const id of ids) {
      await page.goto(`sample=${id}`);
      const tables = await page.eval(`${st}.project.tables.map((t) => [t.id, t.kind + ":" + t.entryMode])`);
      for (const [tid, sig] of tables) {
        const types = await page.eval(`${F}.ANALYSES.filter((a) => a.kinds.includes(${st}.project.tables.find((t) => t.id === ${JSON.stringify(tid)}).kind)).map((a) => a.type)`);
        for (const type of types) {
          if (seen.has(`${sig}:${type}`)) continue;
          seen.add(`${sig}:${type}`);
          await page.eval(`${st}.setDialog({ kind: "analyze", tableId: ${JSON.stringify(tid)}, preset: ${JSON.stringify(type)} })`);
          await page.until(modalOpen);
          await page.healthy(`${id}: ${type} options`);
          const before = await page.eval(`${st}.project.analyses.length`);
          await page.click('[aria-modal="true"] button', "OK");
          await page.until(`${st}.project.analyses.length > ${before} || !${modalOpen}`);
          if (await page.eval(`!!${modalOpen}`)) await page.key("Escape");
          await sleep(80);
          await page.healthy(`${id}: ${type} results`);
          n++;
        }
      }
    }
    return `${n} analysis × table-type combinations`;
  },

  /** Typing in a cell, undo and redo, and the change history. */
  async editing(page) {
    await page.goto("sample=groups");
    const v0 = await page.eval(`${st}.project.tables[0].datasets[0].values[0][0]`);
    await page.click("td", String(v0));
    await page.type("600");
    await page.key("Enter");
    await page.until(`${st}.project.tables[0].datasets[0].values[0][0] === 600`);
    await page.key("z", 4); // ⌘Z
    await page.until(`${st}.project.tables[0].datasets[0].values[0][0] === ${v0}`);
    await page.eval(`${F}.flushChanges()`);
    const log = await page.eval(`${F}.changeLog().map((e) => e.what)`);
    if (!log.some((w) => w.startsWith("Changed 1 value")) || !log.some((w) => w.startsWith("Undo: "))) throw new Error(`change history: ${JSON.stringify(log)}`);
    await page.healthy("editing");
    return "typed, undone, recorded";
  },

  /** Renaming a column: the first click selects the whole title, a second click places the cursor. */
  async rename(page) {
    await page.goto("sample=groups");
    const title = await page.eval(`${st}.project.tables[0].datasets[0].title`);
    await page.click("th span", title);
    const field = `document.querySelector('input[aria-label="Column title"]')`;
    await page.until(`${field} && document.activeElement === ${field} && ${field}.selectionStart === 0 && ${field}.selectionEnd === ${title.length}`);
    // a second click just after the first letter: the field stays open, with the cursor there
    const at = await page.eval(`(() => { const r = ${field}.getBoundingClientRect(); return { x: r.left + 3 + parseFloat(getComputedStyle(${field}).paddingLeft) + 4, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    await sleep(300);
    const s = await page.eval(`${field} && document.activeElement === ${field} ? [${field}.selectionStart, ${field}.selectionEnd] : null`);
    if (!s) throw new Error("the second click closed the title field");
    if (s[0] !== s[1] || s[0] >= title.length) throw new Error(`second click left the selection at ${s}`);
    await page.type("Q");
    await page.key("Enter");
    const want = title.slice(0, s[0]) + "Q" + title.slice(s[0]);
    await page.until(`${st}.project.tables[0].datasets[0].title === ${JSON.stringify(want)}`);
    await page.healthy("rename");
    return `"${title}" → "${want}"`;
  },

  /** A trackpad pinch (a wheel event with Ctrl held) zooms the graph in and out. */
  async graphZoom(page) {
    await page.goto("sample=groups&view=graph");
    const pct = `+[...document.querySelectorAll('button[title="Actual size (⌘0)"]')].find((b) => b.offsetParent)?.textContent.replace("%", "")`;
    await page.until(`${pct} > 0`);
    const before = await page.eval(pct);
    const at = await page.locate(".keep-light svg");
    const pinch = async (deltaY) => {
      for (let i = 0; i < 4; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY, modifiers: 2 });
      await sleep(200);
    };
    await pinch(-15);
    const zoomedIn = await page.eval(pct);
    if (!(zoomedIn > before)) throw new Error(`pinching out left the zoom at ${zoomedIn}% (was ${before}%)`);
    await pinch(15);
    const zoomedOut = await page.eval(pct);
    if (!(zoomedOut < zoomedIn)) throw new Error(`pinching in left the zoom at ${zoomedOut}% (was ${zoomedIn}%)`);
    await page.healthy("graphZoom");
    return `${before}% → ${zoomedIn}% → ${zoomedOut}%`;
  },

  /** The toolbar's Analyze button, every tool window, Escape to close. */
  async dialogs(page) {
    await page.goto("sample=groups");
    await page.click("button", "Analyze");
    await page.until(modalOpen);
    await page.key("Escape");
    await page.until(`!${modalOpen}`);
    for (const tool of ["guide", "power", "pvalues", "methods", "history", "reuse"]) {
      await page.eval(`${F}.openTool(${JSON.stringify(tool)})`);
      await page.until(modalOpen);
      await page.healthy(`tool ${tool}`);
      await page.key("Escape");
      await page.until(`!${modalOpen}`);
    }
    // the guide: answer the first question
    await page.eval(`${F}.openTool("guide")`);
    await page.until(modalOpen);
    await page.click('[aria-modal="true"] button', "Whether groups differ");
    await page.healthy("guide answer");
    await page.key("Escape");
    return "Analyze dialog and 6 tools";
  },

  /** The welcome window lists recent projects below the spreadsheet-template box. */
  async recent(page) {
    await page.goto("");
    await page.eval(`localStorage.setItem("finch.recentProjects", JSON.stringify(["/Users/ana/Documents/Lab/Mouse study.finch", "/Users/ana/Desktop/Pilot.finch"]))`);
    await page.eval(`${st}.setDialog(null)`);
    await page.eval(`${st}.setDialog({ kind: "welcome" })`);
    await page.until(`[...document.querySelectorAll('[aria-modal="true"] button')].some((b) => b.title === "/Users/ana/Desktop/Pilot.finch")`);
    const order = await page.eval(`(() => { const t = document.querySelector('[aria-modal="true"]').innerText; return t.indexOf("Recent projects") > t.indexOf("Prefer to fill in data in Excel"); })()`);
    if (!order) throw new Error("Recent projects should sit below the spreadsheet-template box");
    await page.screenshot("welcome-recent");
    await page.healthy("welcome with recent projects");
    await page.eval(`localStorage.removeItem("finch.recentProjects")`);
    return "2 recent projects listed";
  },

  /** Plate reader import with a saved plate map, through to a new table. */
  async plate(page) {
    await page.goto("sample=groups&plate=mapped");
    await page.until(modalOpen);
    const before = await page.eval(`${st}.project.tables.length`);
    await page.click('[aria-modal="true"] button', "Import");
    await page.until(`${st}.project.tables.length === ${before + 1}`);
    const groups = await page.eval(`${st}.project.tables.at(-1).datasets.map((d) => d.title)`);
    if (groups.join() !== "Wild type,Knockout") throw new Error(`plate groups: ${groups}`);
    await page.healthy("plate");
    return "96-well plate → 2 groups";
  },

  /** Export window with the journal figure check; fitting a graph to Nature's single column. */
  async exportCheck(page) {
    await page.goto("sample=groups&view=graph&export=nature");
    await page.until(`document.querySelector('[aria-label="Figure check"]')`);
    await page.click('[aria-modal="true"] button', "Fit text and lines");
    await page.until(`${st}.project.graphs[0].format.fontSize === 6`, 8000);
    await page.healthy("export");
    return "figure check and fit";
  },

  /** Calculated tables: the steps dialog, and following an edit of the source. */
  async calculated(page) {
    await page.goto("sample=groups&derived=edit");
    await page.until(modalOpen);
    await page.click('[aria-modal="true"] button', "Update");
    await page.until(`!${modalOpen}`);
    // the calculated table is the second one; it must follow an edit of the first
    const before = await page.eval(`${st}.project.tables[1].datasets[1].values[0][0]`);
    await page.eval(`${st}.apply((d) => { d.tables[0].datasets[1].values[0][0] *= 3; })`);
    await sleep(100);
    const after = await page.eval(`${st}.project.tables[1].datasets[1].values[0][0]`);
    // log10(3x) − log10(x) = log10(3)
    if (!(Math.abs(after - before - Math.log10(3)) < 1e-9)) throw new Error(`calculated value ${before} → ${after}`);
    await page.healthy("calculated");
    return "steps dialog and recalculation";
  },

  /** The mistake checker's status-bar list. */
  async checks(page) {
    await page.goto("sample=groups");
    await page.click("button", "thing");
    await page.healthy("checks");
    return "checks list opened";
  },

  /** Two analyses compare the same groups: adding brackets asks which results sheet to use. */
  async pSource(page) {
    await page.goto("sample=groups&view=graph");
    await page.eval(`${st}.apply((d) => void d.analyses.push({ id: "tt", name: "t test of Vehicle and Low dose", tableId: d.tables[0].id, type: "ttest", options: { a: 0, b: 1, paired: false, welch: false, tails: "two" } }))`);
    await page.eval(`${F}.addPValueBrackets(${st}.selection.id)`);
    await page.until(modalOpen);
    await page.healthy("results chooser");
    await page.click('[aria-modal="true"] label', "t test of Vehicle");
    await page.click('[aria-modal="true"] button', "Add brackets");
    await page.until(`!${modalOpen}`);
    const g = `${st}.project.graphs.find((x) => x.id === ${st}.selection.id)`;
    await page.until(`${g}.brackets.length === 1 && ${g}.brackets[0].sourceId === "tt" && ${g}.pSourceId === "tt"`);
    await page.healthy("brackets from the t test");
    return "chooser shown, brackets from the chosen sheet";
  },

  /** A long table: only nearby rows are drawn, scrolling and jumping to the end still work. */
  async bigTable(page) {
    await page.goto("sample=groups");
    await page.eval(`${st}.apply((d) => {
      const t = d.tables[0];
      t.nRows = 3000;
      t.rowTitles = Array.from({ length: 3000 }, (_, i) => t.rowTitles[i] ?? "");
      t.datasets.forEach((ds, k) => (ds.values = ds.values.map((col, s) => Array.from({ length: 3000 }, (_, i) => i + k * 0.25 + s * 0.01))));
    })`);
    await page.until(`document.querySelectorAll("tbody tr").length > 0`);
    const drawn = await page.eval(`document.querySelectorAll("tbody tr td[data-cell]").length`);
    if (drawn > 400 * 4) throw new Error(`${drawn} cells drawn for a 3000-row table (expected only the visible rows)`);
    // click a cell, then ⌘↓ to the last row
    await page.click("td[data-cell]", "0");
    await page.key("ArrowDown", 4);
    await page.until(`!!document.querySelector('[data-cell="2999-1"]')`, 4000);
    await page.type("7");
    await page.key("Enter");
    await page.until(`${st}.project.tables[0].datasets[0].values[0][2999] === 7`);
    // scroll back to the top: the first rows are drawn again
    await page.eval(`document.querySelector("table").parentElement.scrollTop = 0`);
    await page.until(`!!document.querySelector('[data-cell="0-1"]')`);
    await page.healthy("big table");
    return `3000 rows, ${drawn} cells drawn`;
  },

  /**
   * Responsiveness: time from a graph edit (or a sheet switch) until the next frame is drawn,
   * for every sample graph. Fails above 250 ms; FINCH_PROFILE=1 also prints where the time goes
   * for the slowest graph (build with `npx vite build --minify false --outDir dist-prof` and run
   * with FINCH_DIST=dist-prof for readable names).
   */
  async perf(page) {
    const frame = `new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))`;
    const timeIt = (expr) => page.eval(`(async () => { await ${frame}; const t0 = performance.now(); ${expr}; await ${frame}; return performance.now() - t0; })()`);
    const gsel = `${st}.project.graphs.find((x) => x.id === ${st}.selection?.id)`;
    const edit = (body) => `${st}.apply((d) => { const g = d.graphs.find((x) => x.id === ${st}.selection.id); ${body} })`;
    const ids = await (await page.goto("sample=groups"), page.eval(`${F}.SAMPLES.map((s) => s.id)`));
    const rows = [];
    for (const id of ids) {
      await page.goto(`sample=${id}&view=graph`);
      if (!(await page.eval(`!!${gsel}`))) continue;
      const kind = await page.eval(`${gsel}.kind`);
      const times = { reverse: [], pointSize: [], toTable: [], toGraph: [] };
      for (let k = 0; k < 3; k++) {
        times.reverse.push(await timeIt(edit("g.format.yAxis.reverse = !g.format.yAxis.reverse;")));
        times.pointSize.push(await timeIt(edit("g.format.pointSize = (g.format.pointSize ?? 5) + 0.5;")));
      }
      const gid = await page.eval(`${st}.selection.id`);
      const tid = await page.eval(`${gsel}.tableId`);
      for (let k = 0; k < 2; k++) {
        times.toTable.push(await timeIt(`${st}.select({ type: "table", id: ${JSON.stringify(tid)} })`));
        times.toGraph.push(await timeIt(`${st}.select({ type: "graph", id: ${JSON.stringify(gid)} })`));
      }
      const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
      rows.push({ id, kind, ...Object.fromEntries(Object.entries(times).map(([k, v]) => [k, Math.round(med(v))])) });
    }
    rows.sort((a, b) => b.reverse + b.pointSize - (a.reverse + a.pointSize));
    console.log("      graph edit / sheet switch, ms (median):");
    for (const r of rows) console.log(`      ${r.id.padEnd(14)} ${r.kind.padEnd(14)} reverse ${String(r.reverse).padStart(4)}  point size ${String(r.pointSize).padStart(4)}  → table ${String(r.toTable).padStart(4)}  → graph ${String(r.toGraph).padStart(4)}`);
    if (process.env.FINCH_PROFILE) {
      await page.goto(`sample=${rows[0].id}&view=graph`);
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 200 });
      await page.send("Profiler.start");
      for (let k = 0; k < 6; k++) await timeIt(edit("g.format.yAxis.reverse = !g.format.yAxis.reverse;"));
      const { profile } = await page.send("Profiler.stop");
      const self = new Map();
      const dt = new Map();
      profile.samples.forEach((s, i) => dt.set(s, (dt.get(s) ?? 0) + (profile.timeDeltas[i] ?? 0)));
      for (const n of profile.nodes) {
        const cf = n.callFrame;
        const key = `${cf.functionName || "(anonymous)"} ${cf.url.split("/").pop()}:${cf.lineNumber + 1}`;
        self.set(key, (self.get(key) ?? 0) + (dt.get(n.id) ?? 0) / 1000);
      }
      console.log(`      profile of 6 edits on ${rows[0].id} (self time, ms):`);
      for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`        ${v.toFixed(1).padStart(8)}  ${k}`);
    }
    const slow = rows.filter((r) => Math.max(r.reverse, r.pointSize, r.toTable, r.toGraph) > 250);
    if (slow.length) throw new Error(`slow (> 250 ms): ${slow.map((r) => r.id).join(", ")}`);
    return `${rows.length} graphs`;
  },

  /** With two data tables, New graph asks which one (and which type), then makes it. */
  async newGraph(page) {
    await page.goto("sample=groups");
    await page.eval(`${st}.apply((d) => void d.tables.push(${F}.newTable("column", { name: "Second table" })))`);
    const n0 = await page.eval(`${st}.project.graphs.length`);
    await page.click('button[title="New graph"]');
    await page.until(modalOpen);
    await page.click('[aria-modal="true"] label', "Second table");
    await page.click('[aria-modal="true"] label', "Box & whiskers");
    await page.screenshot("new-graph-dialog");
    await page.click('[aria-modal="true"] button', "Create graph");
    await page.until(`${st}.project.graphs.length === ${n0 + 1}`);
    const g = await page.eval(`(() => { const s = ${st}; const g = s.project.graphs[s.project.graphs.length - 1]; return [s.project.tables.find((t) => t.id === g.tableId).name, g.kind, g.format.title, s.selection.type]; })()`);
    if (JSON.stringify(g) !== JSON.stringify(["Second table", "box", "Second table", "graph"])) throw new Error(`made ${JSON.stringify(g)}`);
    await page.healthy("newGraph");
    return "asked, then made a box plot of the chosen table";
  },

  /** A graph preference changed a moment ago applies to the next new graph, without restarting. */
  async prefsLive(page) {
    await page.goto("sample=groups");
    await page.eval(`${F}.resetSettings()`);
    await page.eval(`${F}.setGraphPref("format", "pointSize", 11)`);
    await page.click('button[title="New graph"]');
    await page.until(`${st}.selection?.type === "graph"`);
    const ps = await page.eval(`(() => { const s = ${st}; return s.project.graphs.find((g) => g.id === s.selection.id).format.pointSize; })()`);
    await page.eval(`${F}.resetSettings()`);
    if (ps !== 11) throw new Error(`the new graph has point size ${ps}`);
    return "new graph used the new point size";
  },

  /** Click the "Row factor" heading of a grouped table to name it. */
  async rowFactor(page) {
    await page.goto("sample=twoWay");
    await page.click("th span", "Row factor");
    await page.until(`document.activeElement?.getAttribute("aria-label") === "Name of the row factor"`);
    await page.type("Treatment");
    await page.key("Enter");
    await page.until(`${st}.project.tables[0].rowFactorTitle === "Treatment"`);
    // a column table: its "Title" heading can be named too
    await page.goto("sample=groups");
    await page.click("th span", "Title");
    await page.until(`document.activeElement?.getAttribute("aria-label") === "Name of the row titles column"`);
    await page.type("Mouse");
    await page.key("Enter");
    await page.until(`${st}.project.tables[0].rowFactorTitle === "Mouse"`);
    // a row title cell: the first click selects it, the second opens it with the cursor after the text
    await page.eval(`${st}.apply((d) => { d.tables[0].rowTitles[0] = "M1"; })`);
    const cell = '[data-cell="0-0"]';
    await page.click(cell);
    await sleep(400);
    if (await page.eval(`!!document.querySelector('input[aria-label="Cell value"]')`)) throw new Error("the first click opened the cell");
    await page.click(cell);
    const f = `document.querySelector('input[aria-label="Cell value"]')`;
    await page.until(`${f} && document.activeElement === ${f}`);
    await sleep(200);
    const s = await page.eval(`[${f}.selectionStart, ${f}.selectionEnd]`);
    if (s[0] !== 2 || s[1] !== 2) throw new Error(`second click left the selection at ${s}`);
    // a click inside the open editor moves the cursor and keeps it open
    const at = await page.eval(`(() => { const r = ${f}.getBoundingClientRect(); return { x: r.left + 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    await sleep(200);
    if (!(await page.eval(`!!${f} && document.activeElement === ${f}`))) throw new Error("a click inside the cell editor closed it");
    await page.key("End");
    await page.type("x");
    await page.key("Enter");
    await page.until(`${st}.project.tables[0].rowTitles[0] === "M1x"`);
    // opening a cell and leaving it unchanged writes nothing: no undo step
    const undoBefore = await page.eval(`${st}.past?.length ?? -1`);
    await page.click('[data-cell="0-1"]');
    await page.click('[data-cell="0-1"]');
    await page.until(`!!document.querySelector('input[aria-label="Cell value"]')`);
    await page.key("Escape");
    await page.click('[data-cell="0-1"]');
    await page.click('[data-cell="0-1"]');
    await page.until(`!!document.querySelector('input[aria-label="Cell value"]')`);
    await page.click('[data-cell="1-1"]');
    await sleep(200);
    const undoAfter = await page.eval(`${st}.past?.length ?? -1`);
    if (undoAfter !== undoBefore) throw new Error(`opening and leaving a cell unchanged added ${undoAfter - undoBefore} undo steps`);
    await page.healthy("rowFactor");
    return "named Treatment and Mouse; row title edited by two clicks";
  },

  /** Zoom buttons and a pinch scale the data table. */
  async gridZoom(page) {
    await page.goto("sample=groups");
    const z = `+(document.querySelector("table[data-grid-zoom]")?.dataset.gridZoom || 1)`;
    await page.click('button[aria-label="Zoom in on the table"]');
    await page.click('button[aria-label="Zoom in on the table"]');
    await page.until(`${z} > 1.15`);
    const at = await page.locate("td");
    for (let i = 0; i < 4; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: 15, modifiers: 2 });
    await sleep(200);
    const pinched = await page.eval(z);
    await page.screenshot("grid-zoom");
    // zoomed, every row number and row title is still drawn where it belongs (they once went blank in the Mac app)
    const hidden = await page.eval(`[...document.querySelectorAll("tbody tr")].slice(0, 8).flatMap((tr) => [...tr.children].slice(0, 2)).filter((td) => { const r = td.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.height < 5 || !(el === td || td.contains(el)); }).length`);
    if (hidden) throw new Error(`${hidden} row numbers / titles are covered or collapsed when zoomed`);
    const rowPx = await page.eval(`document.querySelector("tbody tr td").getBoundingClientRect().height`);
    if (Math.abs(rowPx - 22 * pinched) > 1.5) throw new Error(`a zoomed row is ${rowPx}px high, expected ${22 * pinched}`);
    await page.click("button", `${Math.round(pinched * 100)}%`);
    await page.until(`${z} === 1`);
    await page.healthy("gridZoom");
    return `1.2 → ${pinched} → 1`;
  },

  /** Drag a column heading or a row number to reorder; the graph shows the new order. */
  async reorder(page) {
    const drag = async (from, to) => {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y });
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", clickCount: 1 });
      for (let i = 1; i <= 10; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10, button: "left", buttons: 1 });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", clickCount: 1 });
      await sleep(200);
    };
    await page.goto("sample=twoWay");
    const titles = `${st}.project.tables[0].datasets.map((d) => d.title).join("|")`;
    const before = await page.eval(titles);
    const second = before.split("|")[1];
    const a = await page.locate("th", second);
    const b = await page.locate("th", before.split("|")[0]);
    await drag(a, { x: b.x - (a.x - b.x) / 2 + 4, y: b.y });
    await page.until(`${titles} === ${JSON.stringify([second, before.split("|")[0], ...before.split("|").slice(2)].join("|"))}`);
    const rows = `${st}.project.tables[0].rowTitles.slice(0, 3).join("|")`;
    const r0 = (await page.eval(rows)).split("|");
    const n3 = await page.locate('[data-reorder-group^="grid-row"][data-reorder-index="2"]');
    const n1 = await page.locate('[data-reorder-group^="grid-row"][data-reorder-index="0"]');
    await drag(n3, { x: n1.x, y: n1.y - 8 });
    await page.until(`${rows} === ${JSON.stringify([r0[2], r0[0], r0[1]].join("|"))}`);
    // the graph draws the groups in the new order
    await page.eval(`${st}.select({ type: "graph", id: ${st}.project.graphs[0].id })`);
    await sleep(200);
    const labels = await page.eval(`[...document.querySelectorAll(".keep-light svg text")].map((x) => x.textContent)`);
    const at = (x) => labels.indexOf(x);
    if (!(at(r0[2]) >= 0 && at(r0[2]) < at(r0[0]) && at(r0[0]) < at(r0[1]))) throw new Error(`graph labels in order ${labels.join(", ")}`);
    await page.healthy("reorder");
    return "column and row dragged; graph follows";
  },

  /** Settings ▸ Graphs: save the preferences as a named style profile. */
  async profiles(page) {
    await page.goto("sample=groups");
    await page.eval(`${F}.resetSettings()`);
    await page.eval(`${st}.setDialog({ kind: "settings" })`);
    await page.until(modalOpen);
    await page.click('[aria-modal="true"] button', "Graph");
    await page.click('[aria-modal="true"] button', "Save as new profile");
    await page.until(`document.activeElement?.getAttribute("aria-label") === "Profile name"`);
    await page.type("Posters");
    await page.key("Enter");
    const saved = `JSON.parse(localStorage.getItem("finch.settings") || "{}")`;
    await page.until(`${saved}.activeProfile === "Posters" && ${saved}.graphProfiles?.length === 1`);
    await page.screenshot("profiles");
    await page.eval(`${F}.resetSettings()`);
    await page.healthy("profiles");
    return "saved “Posters”";
  },

  /** Graph of chosen variables: drag a variable onto Y and another onto Group by. */
  async variables(page) {
    await page.goto("sample=cohort");
    await page.eval(`(() => { const s = ${st}; const g = ${F}.newGraph(s.project.tables[0], "scatter"); s.apply((d) => void d.graphs.push(g)); s.select({ type: "graph", id: g.id }); })()`);
    await page.until(`document.querySelector('[aria-label="Variables to graph"]')`);
    const dragTo = async (chip, slot) => {
      const a = await page.locate('[aria-label="Variables to graph"] button', chip);
      const b = await page.locate(`[data-var-slot="${slot}"]`);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x, y: a.y });
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", clickCount: 1 });
      for (let i = 1; i <= 8; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8, button: "left", buttons: 1 });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", clickCount: 1 });
      await sleep(150);
    };
    const vars = `(() => { const s = ${st}; return JSON.stringify(s.project.graphs.find((g) => g.id === s.selection.id).vars ?? null); })()`;
    await dragTo("Biomarker", "y");
    await page.until(`${vars} === '{"y":4}'`);
    await dragTo("Sex", "group");
    await page.until(`${vars} === '{"y":4,"group":2}'`);
    await page.click('[aria-label="Variables to graph"] button', "BMI");
    await page.until(`${vars} === '{"y":1,"group":2}'`);
    await page.screenshot("variables");
    await page.healthy("variables");
    return "Y and Group by set by dragging, Y changed by a click";
  },

  /** The graph type panel turns a bar graph sideways. */
  async sideways(page) {
    await page.goto("sample=twoWay&view=graph");
    await page.click('button[title="Format graph (⇧⌘F)"]').catch(() => {});
    await page.until(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && b.textContent === "Sideways")`);
    await page.click("button", "Sideways");
    await page.until(`${st}.project.graphs[0].format.horizontal === true`);
    await page.screenshot("sideways");
    await page.healthy("sideways");
    return "turned sideways";
  },

  /** Every visible control has a name a screen reader can announce. */
  async a11y(page) {
    const unnamed = `(() => {
      const named = (el) => {
        if ((el.getAttribute("aria-label") || "").trim() || (el.getAttribute("title") || "").trim()) return true;
        const by = el.getAttribute("aria-labelledby");
        if (by && by.split(/\\s+/).some((id) => document.getElementById(id)?.textContent.trim())) return true;
        if (el.labels && [...el.labels].some((l) => l.textContent.trim())) return true;
        if ((el.tagName === "BUTTON" || el.getAttribute("role") === "button") && el.textContent.trim()) return true;
        if (el.tagName === "INPUT" && ["button", "submit"].includes(el.type) && el.value) return true;
        if (el.getAttribute("placeholder")) return true;
        return false;
      };
      const out = [];
      const root = document.querySelector('[aria-modal="true"]') || document;
      for (const el of root.querySelectorAll("button, input, select, textarea, [role=button]")) {
        if (el.type === "hidden" || el.closest("[aria-hidden=true]")) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
        if (el.dataset.gridClipboard) continue;
        if (!named(el)) {
          const near = (el.closest("label, div")?.textContent || "").trim().slice(0, 40);
          out.push(el.tagName.toLowerCase() + (el.type ? "[" + el.type + "]" : "") + " near “" + near + "”");
        }
      }
      return [...new Set(out)];
    })()`;
    const problems = [];
    const seen = new Set();
    const look = async (where) => {
      for (const u of await page.eval(unnamed)) if (!seen.has(u)) (seen.add(u), problems.push(`${where}: ${u}`));
    };
    for (const [q, where] of [
      ["sample=groups", "data table"],
      ["sample=groups&view=graph", "graph editor"],
      ["sample=twoWay&view=graph", "grouped graph"],
      ["sample=doseResponse&view=graph&kind=xy", "XY graph"],
    ]) {
      await page.goto(q);
      await look(where);
    }
    await page.goto("sample=groups");
    await page.eval(`${st}.setDialog({ kind: "analyze", tableId: ${st}.project.tables[0].id })`);
    await page.until(modalOpen);
    await look("Analyze dialog");
    await page.key("Escape");
    for (const tool of ["guide", "power", "pvalues", "methods", "history", "reuse"]) {
      await page.eval(`${F}.openTool(${JSON.stringify(tool)})`);
      await page.until(modalOpen);
      await look(`tool ${tool}`);
      await page.key("Escape");
      await page.until(`!${modalOpen}`);
    }
    for (const [q, where] of [
      ["sample=groups&plate=mapped", "plate import"],
      ["sample=groups&view=graph&export=nature", "export"],
      ["sample=groups&derived=edit", "calculated table"],
    ]) {
      await page.goto(q);
      await page.until(modalOpen);
      await look(where);
    }
    if (problems.length) throw new Error(`${problems.length} unnamed controls:\n    ${problems.join("\n    ")}`);
    return "every control has a name";
  },
};

// ---------------------------------------------------------------- run

async function main() {
  start(join(root, "node_modules", ".bin", "vite"), ["preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1", ...(process.env.FINCH_DIST ? ["--outDir", process.env.FINCH_DIST] : [])], { cwd: root });
  await waitFor(BASE);
  const profile = mkdtempSync(join(tmpdir(), "finch-ui-"));
  start(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, "--window-size=1400,900", "--no-first-run", "--no-default-browser-check", "about:blank"]);
  await waitFor(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
  const target = targets.find((t) => t.type === "page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.addEventListener("open", r);
    ws.addEventListener("error", j);
  });
  const page = new Page(ws);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

  let failed = 0;
  for (const [name, run] of Object.entries(scenarios)) {
    if (only.length && !only.includes(name)) continue;
    const t0 = Date.now();
    page.problems = [];
    try {
      const what = await run(page);
      console.log(`  ✓ ${name} (${what}) ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      failed++;
      const shot = await page.screenshot(name).catch(() => "");
      console.log(`  ✗ ${name}: ${e.message}${shot ? `\n    screenshot: ${shot}` : ""}`);
    }
  }
  ws.close();
  stopAll();
  // let Chrome finish writing its profile before removing it (best effort: it is a temporary folder)
  await Promise.all(children.map((c) => (c.exitCode === null ? new Promise((r) => c.once("exit", r)) : null)));
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* the system cleans its temporary folder */
  }
  console.log(failed ? `\n${failed} scenario${failed === 1 ? "" : "s"} failed` : "\nAll scenarios passed");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  stopAll();
  process.exit(1);
});
