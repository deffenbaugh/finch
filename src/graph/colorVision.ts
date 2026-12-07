/**
 * Colour-vision check: how a graph looks with the common forms of colour blindness, and which data-set
 * colours become hard to tell apart.
 *
 * Simulation matrices (severity 1, applied to linear RGB) are from Machado, Oliveira & Fernandes (2009),
 * "A physiologically-based model for simulation of color vision deficiency", IEEE TVCG 15(6).
 * Colour differences are CIE76 ΔE in CIELAB (D65 white).
 */
import { hexToRgb } from "../lib/palettes";

export type VisionMode = "deuteranopia" | "protanopia" | "tritanopia" | "grayscale";
export const VISION_MODES: Array<{ value: VisionMode; label: string; hint: string }> = [
  { value: "deuteranopia", label: "Deuteranopia", hint: "No green-sensitive cones (most common, about 1 in 16 men)" },
  { value: "protanopia", label: "Protanopia", hint: "No red-sensitive cones" },
  { value: "tritanopia", label: "Tritanopia", hint: "No blue-sensitive cones (rare)" },
  { value: "grayscale", label: "Grayscale", hint: "Printed in black and white" },
];

/** 3 × 3 matrices on linear RGB (row-major). */
export const VISION_MATRICES: Record<VisionMode, number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
  // relative luminance (Rec. 709) in every channel
  grayscale: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};

/** The `values` of an SVG feColorMatrix (type "matrix", 4 × 5) for a mode. feColorMatrix works in linear RGB by default. */
export function feColorMatrixValues(mode: VisionMode): string {
  const m = VISION_MATRICES[mode];
  return [m[0], m[1], m[2], 0, 0, m[3], m[4], m[5], 0, 0, m[6], m[7], m[8], 0, 0, 0, 0, 0, 1, 0].join(" ");
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

/** Linear RGB (0–1) of a colour as seen in the given mode (null = normal vision). */
function simulateLinear(hex: string, mode: VisionMode | null): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  if (!mode) return [r, g, b];
  const m = VISION_MATRICES[mode];
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return [clamp(m[0] * r + m[1] * g + m[2] * b), clamp(m[3] * r + m[4] * g + m[5] * b), clamp(m[6] * r + m[7] * g + m[8] * b)];
}

/** CIELAB (D65) of a linear RGB colour. */
function lab([r, g, b]: [number, number, number]): [number, number, number] {
  const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(X);
  const fy = f(Y);
  const fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE76 colour difference between two colours, both as seen in `mode` (null = normal vision). */
export function deltaE(a: string, b: string, mode: VisionMode | null = null): number {
  const p = lab(simulateLinear(a, mode));
  const q = lab(simulateLinear(b, mode));
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Hex colour of `hex` as seen in the given mode. */
export function simulateColor(hex: string, mode: VisionMode): string {
  const toSrgb = (v: number) => {
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, s)) * 255);
  };
  return "#" + simulateLinear(hex, mode).map((v) => toSrgb(v).toString(16).padStart(2, "0")).join("");
}

/** Below this ΔE two data-set colours are flagged as easy to confuse. */
export const CONFUSION_DELTA_E = 12;

export interface ColorConflict {
  a: number;
  b: number;
  mode: VisionMode | "normal";
  deltaE: number;
}

/**
 * Pairs of colours (by index) that are hard to tell apart with normal vision or in any of `modes` (by default
 * the three colour-blindness simulations; grayscale is left out because most palettes rely on hue).
 * Each pair is reported once, with the mode where the colours are closest. Pairs already too close
 * with normal vision are reported as "normal". Non-hex colours (e.g. "none") are skipped.
 */
export function colorConflicts(colors: string[], threshold = CONFUSION_DELTA_E, modes: VisionMode[] = ["deuteranopia", "protanopia", "tritanopia"]): ColorConflict[] {
  const out: ColorConflict[] = [];
  const ok = (c: string) => /^#[0-9a-f]{6}$/i.test(c) || /^#[0-9a-f]{3}$/i.test(c);
  for (let i = 0; i < colors.length; i++)
    for (let j = i + 1; j < colors.length; j++) {
      if (!ok(colors[i]) || !ok(colors[j]) || colors[i].toLowerCase() === colors[j].toLowerCase()) continue;
      const normal = deltaE(colors[i], colors[j], null);
      if (normal < threshold) {
        out.push({ a: i, b: j, mode: "normal", deltaE: normal });
        continue;
      }
      let worst: ColorConflict | null = null;
      for (const m of modes) {
        const d = deltaE(colors[i], colors[j], m);
        if (d < threshold && (!worst || d < worst.deltaE)) worst = { a: i, b: j, mode: m, deltaE: d };
      }
      if (worst) out.push(worst);
    }
  return out;
}
