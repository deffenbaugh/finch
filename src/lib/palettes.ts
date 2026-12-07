import type { PaletteId } from "../types";

export const PALETTES: Record<PaletteId, { name: string; colors: string[] }> = {
  classic: { name: "Classic", colors: ["#1f4e9c", "#d0312d", "#2e8b3a", "#f08a24", "#7b3fa0", "#8c564b", "#d4459b", "#1aa3b8"] },
  colorblind: { name: "Colorblind Safe (Okabe-Ito)", colors: ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#000000"] },
  viridis: { name: "Viridis", colors: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725", "#482878", "#2c728e", "#addc30"] },
  plasma: { name: "Plasma", colors: ["#0d0887", "#6a00a8", "#b12a90", "#e16462", "#fca636", "#f0f921", "#41049d", "#d8576b"] },
  grayscale: { name: "Grayscale", colors: ["#1a1a1a", "#6b6b6b", "#a8a8a8", "#d4d4d4", "#404040", "#8a8a8a", "#c0c0c0", "#e6e6e6"] },
  nature: { name: "Journal (Nature style)", colors: ["#E64B35", "#4DBBD5", "#00A087", "#3C5488", "#F39B7F", "#8491B4", "#91D1C2", "#DC0000"] },
  science: { name: "Journal (Science style)", colors: ["#3B4992", "#EE0000", "#008B45", "#631879", "#008280", "#BB0021", "#5F559B", "#A20056"] },
  lancet: { name: "Journal (Lancet style)", colors: ["#00468B", "#ED0000", "#42B540", "#0099B4", "#925E9F", "#FDAF91", "#AD002A", "#ADB6B6"] },
  nejm: { name: "Journal (NEJM style)", colors: ["#BC3C29", "#0072B5", "#E18727", "#20854E", "#7876B1", "#6F99AD", "#FFDC91", "#EE4C97"] },
  jama: { name: "Journal (JAMA style)", colors: ["#374E55", "#DF8F44", "#00A1D5", "#B24745", "#79AF97", "#6A6599", "#80796B", "#0F2A33"] },
  tableau: { name: "Tableau 10", colors: ["#4E79A7", "#F28E2B", "#E15759", "#76B7B2", "#59A14F", "#EDC948", "#B07AA1", "#FF9DA7", "#9C755F", "#BAB0AC"] },
  set1: { name: "Bold (Set 1)", colors: ["#E41A1C", "#377EB8", "#4DAF4A", "#984EA3", "#FF7F00", "#FFFF33", "#A65628", "#F781BF"] },
  dark2: { name: "Dark", colors: ["#1B9E77", "#D95F02", "#7570B3", "#E7298A", "#66A61E", "#E6AB02", "#A6761D", "#666666"] },
  pastel: { name: "Pastel", colors: ["#A6CEE3", "#FBB4AE", "#B3DE69", "#FDB462", "#BEBADA", "#FCCDE5", "#8DD3C7", "#FFED6F"] },
  warm: { name: "Warm", colors: ["#7f0000", "#b30000", "#d7301f", "#ef6548", "#fc8d59", "#fdbb84", "#fdd49e", "#feb24c"] },
  cool: { name: "Cool", colors: ["#081d58", "#253494", "#225ea8", "#1d91c0", "#41b6c4", "#7fcdbb", "#00838f", "#4a148c"] },
  earth: { name: "Earth", colors: ["#5c4033", "#8b5a2b", "#a0522d", "#6b8e23", "#556b2f", "#c2b280", "#8f9779", "#3b5323"] },
  neon: { name: "Vivid", colors: ["#ff006e", "#3a86ff", "#8338ec", "#fb5607", "#06d6a0", "#ffbe0b", "#118ab2", "#ef476f"] },
};

/** Large swatch grid for the colour picker: 12 hues × 8 tones + greys. */
export const SWATCHES: string[] = (() => {
  const hues = [0, 15, 30, 45, 60, 90, 130, 170, 195, 215, 260, 300];
  const tones: Array<[number, number]> = [
    [95, 92],
    [85, 82],
    [80, 70],
    [75, 58],
    [80, 48],
    [85, 40],
    [80, 30],
    [70, 20],
  ];
  const out: string[] = [];
  for (const [s, l] of tones) for (const h of hues) out.push(hslToHex(h, s, l));
  const greys = ["#000000", "#1a1a1a", "#333333", "#4d4d4d", "#666666", "#808080", "#999999", "#b3b3b3", "#cccccc", "#e0e0e0", "#f0f0f0", "#ffffff"];
  return [...greys, ...out];
})();

export function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** RGB (0–255) → HSV (h 0–360, s 0–1, v 0–1). */
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rgb: [number, number, number];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return [(rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255];
}

/** Number of colours in a palette before it repeats. */
export function paletteSize(id: PaletteId): number {
  return (PALETTES[id]?.colors ?? PALETTES.classic.colors).length;
}

/** How many times the palette has wrapped around by data set i (0 for the first round of colours). */
export function paletteRound(id: PaletteId, i: number): number {
  return Math.floor(Math.max(0, i) / paletteSize(id));
}

export function paletteColor(id: PaletteId, i: number): string {
  const c = PALETTES[id]?.colors ?? PALETTES.classic.colors;
  return c[((i % c.length) + c.length) % c.length];
}

/** Lighten a hex colour toward white by t ∈ [0, 1]. */
export function lighten(hex: string, t: number): string {
  const [r, g, b] = hexToRgb(hex);
  const f = (c: number) => c + (255 - c) * t;
  return rgbToHex(f(r), f(g), f(b));
}

export function darken(hex: string, t: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * (1 - t), g * (1 - t), b * (1 - t));
}

export function isHexColor(s: string): boolean {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s);
}
