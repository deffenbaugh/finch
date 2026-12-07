/**
 * Rich text for SVG: supports superscripts "^{...}" and subscripts "_{...}"
 * (e.g. "CO_{2}", "10^{6} cells/mL"). Rendered as real <tspan> elements with
 * explicit baseline offsets so the result exports cleanly to SVG and PDF.
 */
interface Segment {
  text: string;
  mode: "normal" | "sup" | "sub";
}

export function parseRich(s: string): Segment[] {
  const out: Segment[] = [];
  const re = /(\^\{[^}]*\}|_\{[^}]*\})/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), mode: "normal" });
    out.push({ text: m[0].slice(2, -1), mode: m[0][0] === "^" ? "sup" : "sub" });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), mode: "normal" });
  return out;
}

/** Plain-text approximation of a rich string (for width estimates). */
export function plainLength(s: string): number {
  return parseRich(s).reduce((n, seg) => n + seg.text.length * (seg.mode === "normal" ? 1 : 0.7), 0);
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
  return (
    <text
      x={x}
      y={y + (rotate ? 0 : dyBase)}
      fontSize={fontSize}
      fontFamily={fontFamily}
      fontWeight={weight}
      fontStyle={italic ? "italic" : undefined}
      textDecoration={underline ? "underline" : undefined}
      textAnchor={anchor}
      fill={fill}
      transform={rotate ? `rotate(${rotate} ${x} ${y})` : undefined}
      dy={rotate ? dyBase : undefined}
    >
      {segs.map((s, i) => {
        const target = s.mode === "sup" ? -0.4 * fontSize : s.mode === "sub" ? 0.25 * fontSize : 0;
        const dy = target - offset;
        offset = target;
        return (
          <tspan key={i} dy={dy || undefined} fontSize={s.mode === "normal" ? undefined : fontSize * 0.7}>
            {s.text}
          </tspan>
        );
      })}
    </text>
  );
}
