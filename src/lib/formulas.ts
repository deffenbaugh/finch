/**
 * Excel-style cell formulas for data tables.
 *
 *   =A5*2          cell in data set A, row 5 (same subcolumn as the formula cell)
 *   =A*2           same row ("row-relative": keeps working after sorting rows)
 *   =X3            the X column (XY and survival tables)
 *   =SUM(A1:A10)   ranges;  =AVERAGE(A:A) whole column;  =MAX(A1:C1) across data sets
 *   =IF(A>10, 1, 0), =LOG10(B), =ROUND(A/3, 2) …
 *
 * Formulas are stored per table as { "ds:sub:row": "=…" } (ds = -1 for X) and
 * their results are written into the ordinary cell values, so every analysis
 * and graph simply sees numbers. Blank inputs give a blank result.
 */
import type { DataTable, Project } from "../types";
import { letter } from "./factory";
import { recalcDerived } from "./derived";

export type FormulaError = "#NAME?" | "#REF!" | "#DIV/0!" | "#VALUE!" | "#CYCLE!" | "#SYNTAX!" | "#NUM!";

class FErr extends Error {
  constructor(public code: FormulaError, msg?: string) {
    super(msg ?? code);
  }
}

// ------------------------------------------------------------------ tokens

type Tok =
  | { t: "num"; v: number }
  | { t: "id"; v: string } // function name or cell reference
  | { t: "op"; v: string }
  | { t: "("; v: "(" }
  | { t: ")"; v: ")" }
  | { t: ","; v: "," }
  | { t: ":"; v: ":" }
  | { t: "str"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const numM = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (numM && !/[A-Za-z_]/.test(src[i - 1] ?? "")) {
      out.push({ t: "num", v: Number(numM[0]) });
      i += numM[0].length;
      continue;
    }
    const idM = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (idM) {
      out.push({ t: "id", v: idM[0].toUpperCase() });
      i += idM[0].length;
      continue;
    }
    if (c === '"') {
      const j = src.indexOf('"', i + 1);
      if (j < 0) throw new FErr("#SYNTAX!", "Unclosed quote");
      out.push({ t: "str", v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>" || two === "!=") {
      out.push({ t: "op", v: two === "!=" ? "<>" : two });
      i += 2;
      continue;
    }
    if ("+-*/^<>=&%".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    if (c === "(" || c === ")" || c === "," || c === ":" || c === ";") {
      out.push(c === ";" ? { t: ",", v: "," } : ({ t: c, v: c } as Tok));
      i++;
      continue;
    }
    throw new FErr("#SYNTAX!", `Unexpected “${c}”`);
  }
  return out;
}

// ------------------------------------------------------------------ AST

type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "ref"; col: string; row: number | null }
  | { k: "range"; a: { col: string; row: number | null }; b: { col: string; row: number | null } }
  | { k: "un"; op: string; x: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "pct"; x: Node }
  | { k: "call"; name: string; args: Node[] };

const REF_RE = /^([A-Z]{1,3})(\d*)$/;

function parse(src: string): Node {
  if (src.includes("#REF!")) throw new FErr("#REF!", "The formula refers to a row or data set that was deleted");
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (t?: string, v?: string) => {
    const x = toks[p];
    if (!x || (t && x.t !== t) || (v && x.v !== v)) throw new FErr("#SYNTAX!", x ? `Unexpected “${x.v}”` : "Formula ends too early");
    p++;
    return x;
  };
  const isOp = (...ops: string[]) => peek()?.t === "op" && ops.includes(peek()!.v as string);
  const cmp = (): Node => {
    let a = concat();
    while (isOp("=", "<>", "<", ">", "<=", ">=")) {
      const op = eat().v as string;
      a = { k: "bin", op, a, b: concat() };
    }
    return a;
  };
  const concat = (): Node => {
    let a = add();
    while (isOp("&")) {
      eat();
      a = { k: "bin", op: "&", a, b: add() };
    }
    return a;
  };
  const add = (): Node => {
    let a = mul();
    while (isOp("+", "-")) {
      const op = eat().v as string;
      a = { k: "bin", op, a, b: mul() };
    }
    return a;
  };
  const mul = (): Node => {
    let a = unary();
    while (isOp("*", "/")) {
      const op = eat().v as string;
      a = { k: "bin", op, a, b: unary() };
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp("-", "+")) {
      const op = eat().v as string;
      return { k: "un", op, x: unary() };
    }
    return pow();
  };
  const pow = (): Node => {
    const a = postfix();
    if (isOp("^")) {
      eat();
      return { k: "bin", op: "^", a, b: unary() };
    }
    return a;
  };
  const postfix = (): Node => {
    let a = atom();
    while (isOp("%")) {
      eat();
      a = { k: "pct", x: a };
    }
    return a;
  };
  const refOf = (id: string) => {
    const m = REF_RE.exec(id);
    if (!m) return null;
    return { col: m[1], row: m[2] ? Number(m[2]) : null };
  };
  const atom = (): Node => {
    const x = peek();
    if (!x) throw new FErr("#SYNTAX!", "Formula ends too early");
    if (x.t === "num") return (p++, { k: "num", v: x.v });
    if (x.t === "str") return (p++, { k: "str", v: x.v });
    if (x.t === "(") {
      eat();
      const e = cmp();
      eat(")");
      return e;
    }
    if (x.t === "id") {
      p++;
      if (peek()?.t === "(") {
        eat();
        const args: Node[] = [];
        if (peek()?.t !== ")") {
          args.push(cmp());
          while (peek()?.t === ",") {
            eat();
            args.push(cmp());
          }
        }
        eat(")");
        return { k: "call", name: x.v, args };
      }
      const a = refOf(x.v);
      if (!a) {
        if (x.v === "TRUE" || x.v === "FALSE") return { k: "num", v: x.v === "TRUE" ? 1 : 0 };
        throw new FErr("#NAME?", `Unknown name “${x.v}”`);
      }
      if (peek()?.t === ":") {
        eat();
        const y = eat("id");
        const b = refOf(String(y.v));
        if (!b) throw new FErr("#REF!", `Bad range end “${y.v}”`);
        return { k: "range", a, b };
      }
      return { k: "ref", ...a };
    }
    throw new FErr("#SYNTAX!", `Unexpected “${x.v}”`);
  };
  const e = cmp();
  if (p < toks.length) throw new FErr("#SYNTAX!", `Unexpected “${toks[p].v}”`);
  return e;
}

// ------------------------------------------------------------------ functions

type Val = number | null | string | Val[];

const flat = (args: Val[]): number[] => {
  const out: number[] = [];
  const walk = (v: Val) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  };
  args.forEach(walk);
  return out;
};
const scalar = (v: Val): number | null => {
  if (Array.isArray(v)) throw new FErr("#VALUE!", "A range can only be used inside a function like SUM()");
  if (typeof v === "string") {
    const n = Number(v);
    if (v.trim() === "" || !Number.isFinite(n)) throw new FErr("#VALUE!", "Text where a number was expected");
    return n;
  }
  return v;
};
const need = (args: unknown[], lo: number, hi = lo) => {
  if (args.length < lo || args.length > hi) throw new FErr("#VALUE!", `Expects ${lo === hi ? lo : `${lo}–${hi}`} argument${hi === 1 ? "" : "s"}`);
};
const num1 = (f: (x: number) => number) => (args: Val[]) => {
  need(args, 1);
  const x = scalar(args[0]);
  return x == null ? null : f(x);
};
const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
const sd = (x: number[]) => {
  const m = mean(x);
  return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1));
};
const median = (x: number[]) => {
  const s = [...x].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const nonEmpty = (x: number[]) => {
  if (!x.length) throw new FErr("#DIV/0!", "No values");
  return x;
};

export interface FnInfo {
  name: string;
  args: string;
  doc: string;
  fn: (args: Val[]) => Val;
}

export const FUNCTIONS: FnInfo[] = [
  { name: "SUM", args: "values…", doc: "Sum of the values (blanks ignored)", fn: (a) => flat(a).reduce((s, v) => s + v, 0) },
  { name: "AVERAGE", args: "values…", doc: "Mean of the values", fn: (a) => mean(nonEmpty(flat(a))) },
  { name: "MEAN", args: "values…", doc: "Mean of the values (same as AVERAGE)", fn: (a) => mean(nonEmpty(flat(a))) },
  { name: "MEDIAN", args: "values…", doc: "Median of the values", fn: (a) => median(nonEmpty(flat(a))) },
  { name: "MIN", args: "values…", doc: "Smallest value", fn: (a) => Math.min(...nonEmpty(flat(a))) },
  { name: "MAX", args: "values…", doc: "Largest value", fn: (a) => Math.max(...nonEmpty(flat(a))) },
  { name: "COUNT", args: "values…", doc: "Number of non-blank values", fn: (a) => flat(a).length },
  { name: "STDEV", args: "values…", doc: "Sample standard deviation (n − 1)", fn: (a) => { const x = flat(a); if (x.length < 2) throw new FErr("#DIV/0!", "Needs 2+ values"); return sd(x); } },
  { name: "SEM", args: "values…", doc: "Standard error of the mean", fn: (a) => { const x = flat(a); if (x.length < 2) throw new FErr("#DIV/0!", "Needs 2+ values"); return sd(x) / Math.sqrt(x.length); } },
  { name: "VAR", args: "values…", doc: "Sample variance", fn: (a) => { const x = flat(a); if (x.length < 2) throw new FErr("#DIV/0!", "Needs 2+ values"); return sd(x) ** 2; } },
  { name: "ABS", args: "x", doc: "Absolute value", fn: num1(Math.abs) },
  { name: "SQRT", args: "x", doc: "Square root", fn: num1((x) => { if (x < 0) throw new FErr("#NUM!", "Square root of a negative number"); return Math.sqrt(x); }) },
  { name: "EXP", args: "x", doc: "e raised to x", fn: num1(Math.exp) },
  { name: "LN", args: "x", doc: "Natural logarithm", fn: num1((x) => { if (x <= 0) throw new FErr("#NUM!", "Log of zero or a negative number"); return Math.log(x); }) },
  { name: "LOG10", args: "x", doc: "Base-10 logarithm", fn: num1((x) => { if (x <= 0) throw new FErr("#NUM!", "Log of zero or a negative number"); return Math.log10(x); }) },
  { name: "LOG2", args: "x", doc: "Base-2 logarithm", fn: num1((x) => { if (x <= 0) throw new FErr("#NUM!", "Log of zero or a negative number"); return Math.log2(x); }) },
  {
    name: "LOG",
    args: "x, [base]",
    doc: "Logarithm (base 10 unless a base is given)",
    fn: (a) => {
      need(a, 1, 2);
      const x = scalar(a[0]);
      const b = a.length > 1 ? scalar(a[1]) : 10;
      if (x == null || b == null) return null;
      if (x <= 0 || b <= 0 || b === 1) throw new FErr("#NUM!", "Invalid logarithm");
      return Math.log(x) / Math.log(b);
    },
  },
  { name: "POWER", args: "x, y", doc: "x raised to the power y", fn: (a) => { need(a, 2); const x = scalar(a[0]); const y = scalar(a[1]); return x == null || y == null ? null : x ** y; } },
  {
    name: "ROUND",
    args: "x, [digits]",
    doc: "Round to a number of decimal places",
    fn: (a) => {
      need(a, 1, 2);
      const x = scalar(a[0]);
      const d = a.length > 1 ? scalar(a[1]) ?? 0 : 0;
      if (x == null) return null;
      const f = 10 ** Math.round(d);
      return Math.round(x * f) / f;
    },
  },
  { name: "INT", args: "x", doc: "Round down to an integer", fn: num1(Math.floor) },
  { name: "MOD", args: "x, divisor", doc: "Remainder after division", fn: (a) => { need(a, 2); const x = scalar(a[0]); const y = scalar(a[1]); if (x == null || y == null) return null; if (y === 0) throw new FErr("#DIV/0!"); return x - y * Math.floor(x / y); } },
  { name: "PI", args: "", doc: "π = 3.14159…", fn: (a) => (need(a, 0), Math.PI) },
  {
    name: "IF",
    args: "condition, if true, [if false]",
    doc: "Choose a value by a condition, e.g. IF(A>10, 1, 0)",
    fn: (a) => {
      need(a, 2, 3);
      const c = scalar(a[0]);
      if (c == null) return null;
      return c ? a[1] : a.length > 2 ? a[2] : 0;
    },
  },
  { name: "AND", args: "conditions…", doc: "1 if every condition is true", fn: (a) => (flat(a).every(Boolean) ? 1 : 0) },
  { name: "OR", args: "conditions…", doc: "1 if any condition is true", fn: (a) => (flat(a).some(Boolean) ? 1 : 0) },
  { name: "NOT", args: "condition", doc: "1 if the condition is false", fn: num1((x) => (x ? 0 : 1)) },
];
const FN = new Map(FUNCTIONS.map((f) => [f.name, f]));

// ------------------------------------------------------------------ references

/** Column letters → data set index ("X" means the X column when the table has one). */
export function colIndex(t: DataTable, col: string): number | "x" | null {
  if (col === "X" && (t.kind === "xy" || t.kind === "survival")) return "x";
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  const ds = n - 1;
  return ds >= 0 && ds < t.datasets.length ? ds : null;
}

export const formulaKey = (ds: number | "x", sub: number, row: number) => `${ds === "x" ? -1 : ds}:${sub}:${row}`;

interface Ctx {
  t: DataTable;
  sub: number;
  row: number; // 0-based row of the formula cell
  self: string;
  get: (key: string) => number | null;
}

function cellValue(ctx: Ctx, col: string, row1: number | null): number | null {
  const ci = colIndex(ctx.t, col);
  if (ci == null) throw new FErr("#REF!", `There is no column ${col}`);
  const row = row1 == null ? ctx.row : row1 - 1;
  if (row < 0) throw new FErr("#REF!", "Rows start at 1");
  const sub = ci === "x" ? 0 : Math.min(ctx.sub, (ctx.t.datasets[ci]?.values.length ?? 1) - 1);
  return ctx.get(formulaKey(ci, sub, row));
}

function evalNode(n: Node, ctx: Ctx): Val {
  switch (n.k) {
    case "num":
      return n.v;
    case "str":
      return n.v;
    case "ref":
      return cellValue(ctx, n.col, n.row);
    case "range": {
      const a = colIndex(ctx.t, n.a.col);
      const b = colIndex(ctx.t, n.b.col);
      if (a == null || b == null) throw new FErr("#REF!", "Bad range");
      const order = (c: number | "x") => (c === "x" ? -1 : c);
      const [c0, c1] = [Math.min(order(a), order(b)), Math.max(order(a), order(b))];
      const whole = n.a.row == null && n.b.row == null;
      const r0 = whole ? 0 : (n.a.row ?? ctx.row + 1) - 1;
      const r1 = whole ? ctx.t.nRows - 1 : (n.b.row ?? ctx.row + 1) - 1;
      const out: Val[] = [];
      for (let c = c0; c <= c1; c++)
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
          const ci = c === -1 ? "x" : c;
          const sub = ci === "x" ? 0 : Math.min(ctx.sub, (ctx.t.datasets[ci]?.values.length ?? 1) - 1);
          const k = formulaKey(ci, sub, r);
          if (k === ctx.self) continue; // a total under its own column skips itself
          out.push(ctx.get(k));
        }
      return out;
    }
    case "pct": {
      const x = scalar(evalNode(n.x, ctx));
      return x == null ? null : x / 100;
    }
    case "un": {
      const x = scalar(evalNode(n.x, ctx));
      return x == null ? null : n.op === "-" ? -x : x;
    }
    case "bin": {
      const av = evalNode(n.a, ctx);
      const bv = evalNode(n.b, ctx);
      if (n.op === "&") return `${Array.isArray(av) ? "" : av ?? ""}${Array.isArray(bv) ? "" : bv ?? ""}`;
      const a = scalar(av);
      const b = scalar(bv);
      if (a == null || b == null) return null;
      switch (n.op) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        case "/":
          if (b === 0) throw new FErr("#DIV/0!", "Division by zero");
          return a / b;
        case "^": {
          const r = a ** b;
          if (!Number.isFinite(r)) throw new FErr("#NUM!", "Result is not a number");
          return r;
        }
        case "=":
          return a === b ? 1 : 0;
        case "<>":
          return a !== b ? 1 : 0;
        case "<":
          return a < b ? 1 : 0;
        case ">":
          return a > b ? 1 : 0;
        case "<=":
          return a <= b ? 1 : 0;
        case ">=":
          return a >= b ? 1 : 0;
      }
      throw new FErr("#SYNTAX!");
    }
    case "call": {
      const f = FN.get(n.name);
      if (!f) throw new FErr("#NAME?", `Unknown function ${n.name}()`);
      // IF evaluates only the branch it needs
      if (n.name === "IF") {
        need(n.args, 2, 3);
        const c = scalar(evalNode(n.args[0], ctx));
        if (c == null) return null;
        return c ? evalNode(n.args[1], ctx) : n.args.length > 2 ? evalNode(n.args[2], ctx) : 0;
      }
      return f.fn(n.args.map((a) => evalNode(a, ctx)));
    }
  }
}

// ------------------------------------------------------------------ evaluation

const parseCache = new Map<string, Node | FErr>();
function parsed(src: string): Node {
  let n = parseCache.get(src);
  if (!n) {
    try {
      n = parse(src.replace(/^=/, ""));
    } catch (e) {
      n = e instanceof FErr ? e : new FErr("#SYNTAX!", String(e));
    }
    if (parseCache.size > 5000) parseCache.clear();
    parseCache.set(src, n);
  }
  if (n instanceof FErr) throw n;
  return n;
}

function rawCell(t: DataTable, key: string): number | null {
  const [ds, sub, row] = key.split(":").map(Number);
  const v = ds === -1 ? t.x[row] : t.datasets[ds]?.values[sub]?.[row];
  return v != null && Number.isFinite(v) ? v : null;
}

export interface CellResult {
  value: number | null;
  error?: FormulaError;
  message?: string;
}

/**
 * Evaluate every formula of a table (dependencies first, cycles reported).
 * Returns the result for each formula key.
 */
export function evaluateTable(t: DataTable, extra?: { key: string; formula: string }): Map<string, CellResult> {
  const formulas: Record<string, string> = { ...(t.formulas ?? {}) };
  if (extra) formulas[extra.key] = extra.formula;
  const done = new Map<string, CellResult>();
  const visiting = new Set<string>();
  const evalKey = (key: string): CellResult => {
    const hit = done.get(key);
    if (hit) return hit;
    if (visiting.has(key)) throw new FErr("#CYCLE!", "The formula refers to itself (directly or through other cells)");
    visiting.add(key);
    const [, sub, row] = key.split(":").map(Number);
    let res: CellResult;
    try {
      const ctx: Ctx = {
        t,
        sub,
        row,
        self: key,
        get: (k) => {
          if (formulas[k] === undefined) return rawCell(t, k);
          const r = evalKey(k);
          if (r.error) throw new FErr(r.error, r.message);
          return r.value;
        },
      };
      const v = evalNode(parsed(formulas[key]), ctx);
      const s = Array.isArray(v) ? (() => { throw new FErr("#VALUE!", "A range needs a function such as SUM(A1:A5)"); })() : v;
      if (typeof s === "string") {
        const n = Number(s);
        res = s.trim() !== "" && Number.isFinite(n) ? { value: n } : { value: null, error: "#VALUE!", message: "The result is text, not a number" };
      } else res = { value: s == null || !Number.isFinite(s) ? null : s };
    } catch (e) {
      const fe = e instanceof FErr ? e : new FErr("#VALUE!", String(e));
      res = { value: null, error: fe.code, message: fe.message };
    }
    visiting.delete(key);
    done.set(key, res);
    return res;
  };
  for (const key of Object.keys(formulas)) {
    try {
      evalKey(key);
    } catch (e) {
      const fe = e instanceof FErr ? e : new FErr("#VALUE!");
      // a cycle surfaced while evaluating a dependency: mark every cell still on the stack
      for (const k of visiting) done.set(k, { value: null, error: fe.code, message: fe.message });
      visiting.clear();
      if (!done.has(key)) done.set(key, { value: null, error: fe.code, message: fe.message });
    }
  }
  return done;
}

/** Write the results of all formulas into the table's values (in place). */
export function recalcTable(t: DataTable) {
  if (!t.formulas || !Object.keys(t.formulas).length) return;
  const res = evaluateTable(t);
  for (const [key, r] of res) {
    const [ds, sub, row] = key.split(":").map(Number);
    if (ds === -1) {
      if (row < t.x.length) t.x[row] = r.value;
    } else {
      const col = t.datasets[ds]?.values[sub];
      if (col && row < col.length) col[row] = r.value;
    }
  }
}

export function recalcProject(p: Project) {
  for (const t of p.tables) if (!t.derived) recalcTable(t);
  recalcDerived(p);
}

/** Move formula cells along with their data (row inserts/deletes, sorting, data-set moves). */
export function remapFormulaKeys(t: DataTable, map: (ds: number, sub: number, row: number) => string | null) {
  if (!t.formulas) return;
  const next: Record<string, string> = {};
  for (const [k, f] of Object.entries(t.formulas)) {
    const [a, b, r] = k.split(":").map(Number);
    const nk = map(a, b, r);
    if (nk) next[nk] = f;
  }
  t.formulas = next;
}

/**
 * Rewrite the references inside every formula after rows or data sets move, are inserted or deleted.
 * `col` maps an old data-set index to its new index (null = deleted); `row` maps an old 0-based row
 * to its new row (null = deleted). References to deleted cells become #REF!; range ends shrink to the
 * nearest remaining row, as in other spreadsheets.
 */
export function rewriteFormulaRefs(t: DataTable, map: { col?: (ds: number) => number | null; row?: (r: number) => number | null; oldRows?: number }) {
  if (!t.formulas) return;
  const hasX = t.kind === "xy" || t.kind === "survival";
  const maxRow = Math.max(map.oldRows ?? t.nRows, 1);
  const mapRow = (r: number, dir: 0 | 1 | -1): number | null => {
    if (!map.row) return r;
    const m = map.row(r);
    if (m != null || dir === 0) return m;
    for (let k = r + dir; k >= 0 && k < maxRow; k += dir) {
      const mk = map.row(k);
      if (mk != null) return mk;
    }
    return null;
  };
  const rewrite = (f: string) =>
    f.replace(/("[^"]*")|\b([A-Za-z]{1,3})(\d*)\b(?!\s*\()/g, (whole, q: string | undefined, colS: string, rowS: string, off: number, str: string) => {
      if (q) return q;
      const col = colS.toUpperCase();
      let newCol = colS;
      if (!(col === "X" && hasX) && map.col) {
        let n = 0;
        for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
        const nc = map.col(n - 1);
        if (nc == null) return "#REF!";
        newCol = letter(nc);
      }
      if (!rowS) return newCol + rowS;
      const before = str.slice(0, off).trimEnd();
      const after = str.slice(off + whole.length).trimStart();
      const dir = after.startsWith(":") ? 1 : before.endsWith(":") ? -1 : 0;
      const nr = mapRow(Number(rowS) - 1, dir);
      if (nr == null) return "#REF!";
      return newCol + String(nr + 1);
    });
  for (const k of Object.keys(t.formulas)) t.formulas[k] = rewrite(t.formulas[k]);
}

/** Copy a formula to another row, shifting explicit row numbers (A5 → A6) like Excel's fill down. */
export function shiftFormulaRows(formula: string, by: number): string {
  // tokens outside quotes: letters followed by digits that are not part of a function name
  return formula.replace(/("[^"]*")|\b([A-Za-z]{1,3})(\d+)\b(?!\s*\()/g, (_m, q, col, row) => (q ? q : `${col}${Math.max(1, Number(row) + by)}`));
}

/** Completion suggestions for the token being typed. */
export function suggestions(t: DataTable, text: string): Array<{ insert: string; label: string; detail: string; kind: "fn" | "col" }> {
  const m = /([A-Za-z_][A-Za-z0-9_]*)$/.exec(text);
  if (!text.startsWith("=") || !m) return [];
  const word = m[1].toUpperCase();
  const out: Array<{ insert: string; label: string; detail: string; kind: "fn" | "col" }> = [];
  if (word.length <= 3 && /^[A-Z]+$/.test(word)) {
    if (word === "X" && (t.kind === "xy" || t.kind === "survival")) out.push({ insert: "X", label: "X", detail: `${t.xTitle || "X"} (X column, same row)`, kind: "col" });
    t.datasets.forEach((d, i) => {
      const L = letter(i);
      if (L.startsWith(word)) out.push({ insert: L, label: L, detail: `${d.title || "Data set " + L} (same row; add a number for a fixed row)`, kind: "col" });
    });
  }
  for (const f of FUNCTIONS) if (f.name.startsWith(word)) out.push({ insert: `${f.name}(`, label: `${f.name}(${f.args})`, detail: f.doc, kind: "fn" });
  return out.slice(0, 9);
}

/** Live preview of a formula being typed in a cell. */
export function previewFormula(t: DataTable, key: string, formula: string): CellResult {
  return evaluateTable(t, { key, formula }).get(key) ?? { value: null };
}
