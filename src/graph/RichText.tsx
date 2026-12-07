/**
 * Rich text for SVG: supports superscripts "^{...}" and subscripts "_{...}"
 * (e.g. "CO_{2}", "10^{6} cells/mL"), nested to any depth ("a_{b^{c}}").
 * Rendered as real <tspan> elements with explicit baseline offsets so the
 * result exports cleanly to SVG and PDF. Markup without a matching closing
 * brace is shown literally.
 */
interface Segment {
  text: string;
  /** Innermost markup around the text. */
  mode: "normal" | "sup" | "sub";
  /** Baseline offset in units of the base font size (negative = up). */
  shift: number;
  /** Font size relative to the base font size. */
  scale: number;
}

/** Characters that are not allowed in XML (control characters other than tab, newline and carriage return). */
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Remove characters that would make an SVG document invalid XML. */
export function stripControlChars(s: string): string {
  return s.replace(XML_INVALID, "");
}

/** Index of the "}" closing the group opened at `open` (the index of "{"), counting nested braces; -1 if unbalanced. */
function matchBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

function parseInto(s: string, out: Segment[], mode: Segment["mode"], shift: number, scale: number) {
  let buf = "";
  const flush = () => {
    if (buf) out.push({ text: buf, mode, shift, scale });
    buf = "";
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if ((c === "^" || c === "_") && s[i + 1] === "{") {
      const close = matchBrace(s, i + 1);
      if (close > 0) {
        flush();
        const sup = c === "^";
        parseInto(s.slice(i + 2, close), out, sup ? "sup" : "sub", shift + (sup ? -0.4 : 0.25) * scale, scale * 0.7);
        i = close + 1;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
}

/** Backslash shortcuts for Greek letters and symbols (\alpha → α, \pm → ±). */
export const SYMBOL_SHORTCUTS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  Gamma: "Γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  kappa: "κ",
  lambda: "λ",
  Lambda: "Λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  Pi: "Π",
  rho: "ρ",
  sigma: "σ",
  Sigma: "Σ",
  tau: "τ",
  phi: "φ",
  Phi: "Φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Omega: "Ω",
  pm: "±",
  times: "×",
  deg: "°",
  le: "≤",
  ge: "≥",
  ne: "≠",
  infty: "∞",
  approx: "≈",
  degC: "°C",
  cdot: "·",
  rarr: "→",
};
const SHORTCUT_KEYS = Object.keys(SYMBOL_SHORTCUTS).sort((a, b) => b.length - a.length);

/** One-line help for text fields that accept rich text. */
export const RICH_TEXT_HELP = "^{…} superscript · _{…} subscript · \\alpha \\beta \\gamma \\delta \\Delta \\mu \\sigma \\pm \\times \\deg \\le \\ge \\infty \\approx (add {} to end a symbol: \\mu{}m)";

/**
 * Replace backslash shortcuts by their symbols. The longest known name that starts right after the
 * backslash is used (\mum → μm); an optional "{}" ends a shortcut; a double backslash is a literal backslash.
 */
export function replaceSymbols(s: string): string {
  if (!s.includes("\\")) return s;
  return s.replace(/\\(\\|[A-Za-z]+)(\{\})?/g, (m, name: string, braces: string | undefined) => {
    if (name === "\\") return "\\";
    const key = SHORTCUT_KEYS.find((k) => name.startsWith(k));
    if (!key) return m;
    return SYMBOL_SHORTCUTS[key] + name.slice(key.length) + (braces && key.length < name.length ? braces : "");
  });
}

export function parseRich(s: string): Segment[] {
  const out: Segment[] = [];
  parseInto(replaceSymbols(stripControlChars(String(s ?? ""))), out, "normal", 0, 1);
  return out;
}

/** Plain-text approximation of a rich string (for width estimates). */
export function plainLength(s: string): number {
  return parseRich(s).reduce((n, seg) => n + seg.text.length * seg.scale, 0);
}

interface Props {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontFamily: string;
  anchor?: "start" | "middle" | "end";
  rotate?: number;
  weight?: "normal" | "bold";
  fill?: string;
  baseline?: "auto" | "middle" | "hanging";
  italic?: boolean;
  underline?: boolean;
}

export function RichText({ text, x, y, fontSize, fontFamily, anchor = "middle", rotate = 0, weight = "normal", fill = "#000", baseline = "auto", italic = false, underline = false }: Props) {
  const segs = parseRich(text);
  let offset = 0;
  // Approximate vertical centring without relying on dominant-baseline (not supported by all PDF converters)
  const dyBase = baseline === "middle" ? fontSize * 0.35 : baseline === "hanging" ? fontSize * 0.8 : 0;
  const transform = rotate ? `rotate(${rotate} ${x} ${y})` : undefined;
  const node = (
    <text
      x={x}
      y={y + (rotate ? 0 : dyBase)}
      fontSize={fontSize}
      fontFamily={fontFamily}
      fontWeight={weight}
      fontStyle={italic ? "italic" : undefined}
      textAnchor={anchor}
      fill={fill}
      transform={underline ? undefined : transform}
      dy={rotate ? dyBase : undefined}
    >
      {segs.map((s, i) => {
        const target = s.shift * fontSize;
        const dy = target - offset;
        offset = target;
        return (
          <tspan key={i} dy={dy || undefined} fontSize={s.scale === 1 ? undefined : fontSize * s.scale}>
            {s.text}
          </tspan>
        );
      })}
    </text>
  );
  if (!underline) return node;
  // PDF converters drop text-decoration, so the underline is drawn as a real line
  const w = plainLength(text) * fontSize * (weight === "bold" ? 0.62 : 0.57);
  const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  const uy = y + dyBase + fontSize * 0.12;
  return (
    <g transform={transform}>
      {node}
      <line x1={x0} x2={x0 + w} y1={uy} y2={uy} stroke={fill} strokeWidth={Math.max(0.5, fontSize / 14)} />
    </g>
  );
}
