/**
 * User-typed equations for curve fitting, with a small hand-written parser
 * (no eval / Function), so any text is safe to compile.
 *
 * Syntax (case-insensitive for X, Y and function names):
 *   Y = Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*Hill))
 * Several lines (or ';'-separated statements) may define intermediate values
 * used by later lines; the last statement must define Y:
 *   k = ln(2)/HalfLife
 *   Y = Y0*exp(-k*X)
 * Operators: + - * / ^ (right-associative; -X^2 = -(X^2)), parentheses,
 * comparisons < <= > >= == != (1 = true, 0 = false) for use in if().
 * Functions: exp ln log (base 10) log10 log2 sqrt abs sin cos tan asin acos
 * atan sinh cosh tanh floor ceil min(…) max(…) pow(a,b) if(cond, a, b).
 * Constant: pi. Every other name is a parameter (in order of first use).
 */
import type { CurveModel } from "./nonlinear";

export class EquationError extends Error {
  constructor(
    message: string,
    public position: number,
  ) {
    super(message);
    this.name = "EquationError";
  }
}

type Node = (x: number, p: number[], v: number[]) => number;

interface Token {
  type: "num" | "id" | "op" | "end";
  text: string;
  value?: number;
  pos: number;
}

function tokenize(src: string, offset: number): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    const numMatch = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (numMatch) {
      out.push({ type: "num", text: numMatch[0], value: Number(numMatch[0]), pos: offset + i });
      i += numMatch[0].length;
      continue;
    }
    const idMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (idMatch) {
      out.push({ type: "id", text: idMatch[0], pos: offset + i });
      i += idMatch[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "==", "!="].includes(two)) {
      out.push({ type: "op", text: two, pos: offset + i });
      i += 2;
      continue;
    }
    if ("+-*/^(),<>=".includes(c)) {
      out.push({ type: "op", text: c, pos: offset + i });
      i++;
      continue;
    }
    throw new EquationError(`Unexpected character "${c}"`, offset + i);
  }
  out.push({ type: "end", text: "", pos: offset + src.length });
  return out;
}

const FUNCS: Record<string, { n: number | "var"; f: (...a: number[]) => number }> = {
  exp: { n: 1, f: Math.exp },
  ln: { n: 1, f: Math.log },
  log: { n: 1, f: Math.log10 },
  log10: { n: 1, f: Math.log10 },
  log2: { n: 1, f: Math.log2 },
  sqrt: { n: 1, f: Math.sqrt },
  abs: { n: 1, f: Math.abs },
  sin: { n: 1, f: Math.sin },
  cos: { n: 1, f: Math.cos },
  tan: { n: 1, f: Math.tan },
  asin: { n: 1, f: Math.asin },
  acos: { n: 1, f: Math.acos },
  atan: { n: 1, f: Math.atan },
  sinh: { n: 1, f: Math.sinh },
  cosh: { n: 1, f: Math.cosh },
  tanh: { n: 1, f: Math.tanh },
  floor: { n: 1, f: Math.floor },
  ceil: { n: 1, f: Math.ceil },
  pow: { n: 2, f: Math.pow },
  min: { n: "var", f: Math.min },
  max: { n: "var", f: Math.max },
};

export interface CompiledEquation extends CurveModel {
  /** Names of the intermediate values defined before the Y line. */
  intermediates: string[];
}

/**
 * Compile a user equation into a curve model that fitModel/fitGlobal accept.
 * `initial` gives initial values by parameter name (default 1 for any
 * parameter not listed). Throws EquationError (with a character position)
 * when the text cannot be parsed.
 */
export function compileEquation(text: string, opts: { initial?: Record<string, number>; name?: string } = {}): CompiledEquation {
  const params: string[] = [];
  const locals: string[] = [];
  const statements: Array<{ target: string; node: Node; pos: number }> = [];
  // split into statements, keeping character offsets for error messages
  const parts: Array<{ s: string; off: number }> = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === "\n" || text[i] === ";") {
      const s = text.slice(start, i);
      if (s.trim()) parts.push({ s, off: start });
      start = i + 1;
    }
  }
  if (!parts.length) throw new EquationError("The equation is empty.", 0);

  for (const part of parts) {
    const toks = tokenize(part.s, part.off);
    let k = 0;
    const peek = () => toks[k];
    const next = () => toks[k++];
    const expect = (t: string) => {
      const tk = next();
      if (tk.text !== t) throw new EquationError(`Expected "${t}"${tk.type === "end" ? " before the end of the line" : ` but found "${tk.text}"`}`, tk.pos);
    };
    const lhs = next();
    if (lhs.type !== "id") throw new EquationError('Each line must start with a name and "=", e.g. "Y = …"', lhs.pos);
    expect("=");
    const target = lhs.text.toLowerCase() === "y" ? "Y" : lhs.text;
    if (target.toLowerCase() === "x") throw new EquationError("X cannot be redefined.", lhs.pos);

    const primary = (): Node => {
      const t = next();
      if (t.type === "num") {
        const v = t.value!;
        return () => v;
      }
      if (t.text === "(") {
        const e = comparison();
        expect(")");
        return e;
      }
      if (t.type === "id") {
        const low = t.text.toLowerCase();
        if (peek().text === "(") {
          next();
          const args: Node[] = [];
          if (peek().text !== ")") {
            args.push(comparison());
            while (peek().text === ",") {
              next();
              args.push(comparison());
            }
          }
          expect(")");
          if (low === "if") {
            if (args.length !== 3) throw new EquationError("if() needs three arguments: if(condition, value if true, value if false)", t.pos);
            const [c, a, b] = args;
            return (x, p, v) => (c(x, p, v) !== 0 ? a(x, p, v) : b(x, p, v));
          }
          const fn = FUNCS[low];
          if (!fn) throw new EquationError(`Unknown function "${t.text}"`, t.pos);
          if (fn.n === "var" ? args.length < 1 : args.length !== fn.n) throw new EquationError(`${low}() needs ${fn.n === "var" ? "at least one argument" : `${fn.n} argument${fn.n > 1 ? "s" : ""}`}`, t.pos);
          if (args.length === 1) {
            const [a] = args;
            return (x, p, v) => fn.f(a(x, p, v));
          }
          return (x, p, v) => fn.f(...args.map((a) => a(x, p, v)));
        }
        if (low === "x") return (x) => x;
        if (low === "pi") return () => Math.PI;
        if (low === "y") throw new EquationError("Y can only appear on the left of the last line.", t.pos);
        if (FUNCS[low] || low === "if") throw new EquationError(`"${t.text}" is a function: write ${low}(…)`, t.pos);
        const li = locals.indexOf(t.text);
        if (li >= 0) return (_x, _p, v) => v[li];
        let pi = params.indexOf(t.text);
        if (pi < 0) {
          if (t.text === target) throw new EquationError(`"${t.text}" is used before it is defined.`, t.pos);
          pi = params.push(t.text) - 1;
        }
        return (_x, p) => p[pi];
      }
      throw new EquationError(t.type === "end" ? "The line ends too early." : `Unexpected "${t.text}"`, t.pos);
    };
    const unary = (): Node => {
      const t = peek();
      if (t.text === "-" || t.text === "+") {
        next();
        const u = unary();
        return t.text === "-" ? (x, p, v) => -u(x, p, v) : u;
      }
      return power();
    };
    const power = (): Node => {
      const base = primary();
      if (peek().text === "^") {
        next();
        const ex = unary();
        return (x, p, v) => Math.pow(base(x, p, v), ex(x, p, v));
      }
      return base;
    };
    const term = (): Node => {
      let left = unary();
      while (peek().text === "*" || peek().text === "/") {
        const op = next().text;
        const l = left;
        const r = unary();
        left = op === "*" ? (x, p, v) => l(x, p, v) * r(x, p, v) : (x, p, v) => l(x, p, v) / r(x, p, v);
      }
      return left;
    };
    const additive = (): Node => {
      let left = term();
      while (peek().text === "+" || peek().text === "-") {
        const op = next().text;
        const l = left;
        const r = term();
        left = op === "+" ? (x, p, v) => l(x, p, v) + r(x, p, v) : (x, p, v) => l(x, p, v) - r(x, p, v);
      }
      return left;
    };
    function comparison(): Node {
      const left = additive();
      const op = peek().text;
      const cmp: Record<string, (a: number, b: number) => boolean> = {
        "<": (a, b) => a < b,
        "<=": (a, b) => a <= b,
        ">": (a, b) => a > b,
        ">=": (a, b) => a >= b,
        "==": (a, b) => a === b,
        "!=": (a, b) => a !== b,
      };
      if (cmp[op]) {
        next();
        const right = additive();
        const fn = cmp[op];
        return (x, p, v) => (fn(left(x, p, v), right(x, p, v)) ? 1 : 0);
      }
      return left;
    }
    const node = comparison();
    const rest = peek();
    if (rest.type !== "end") throw new EquationError(`Unexpected "${rest.text}"`, rest.pos);
    if (target !== "Y") {
      if (params.includes(target)) throw new EquationError(`"${target}" is used before it is defined.`, lhs.pos);
      if (locals.includes(target)) throw new EquationError(`"${target}" is defined twice.`, lhs.pos);
      locals.push(target);
    }
    statements.push({ target, node, pos: lhs.pos });
  }
  const last = statements[statements.length - 1];
  if (last.target !== "Y") throw new EquationError('The last line must define Y, e.g. "Y = …"', last.pos);
  if (statements.slice(0, -1).some((s) => s.target === "Y")) throw new EquationError("Y must be defined only once, on the last line.", statements.find((s) => s.target === "Y")!.pos);
  if (!params.length) throw new EquationError("The equation has no parameters to fit.", 0);

  const nLoc = locals.length;
  const body = statements.slice(0, -1).map((s) => s.node);
  const yNode = last.node;
  const f = (x: number, p: number[]) => {
    const v = new Array<number>(nLoc);
    for (let i = 0; i < nLoc; i++) v[i] = body[i](x, p, v);
    return yNode(x, p, v);
  };
  const grad = (x: number, p: number[]) =>
    p.map((val, i) => {
      const h = Math.max(1e-7, Math.abs(val) * 1e-6);
      const up = [...p];
      const dn = [...p];
      up[i] += h;
      dn[i] -= h;
      return (f(x, up) - f(x, dn)) / (2 * h);
    });
  const initial = opts.initial ?? {};
  return {
    id: "custom",
    name: opts.name ?? "User equation",
    equation: parts.map((q) => q.s.trim()).join("\n"),
    params,
    intermediates: locals,
    f,
    grad,
    init: (_x, _y, fixed) => params.map((name, i) => fixed?.[i] ?? (Number.isFinite(initial[name]) ? initial[name] : 1)),
  } as CompiledEquation;
}
