/**
 * Nonlinear least-squares regression with the Levenberg–Marquardt
 * algorithm (Marquardt diagonal scaling, analytic Jacobians), asymptotic
 * standard errors, 95% confidence intervals, and confidence bands by the
 * delta method — the standard quantities reported for a curve fit.
 */
import { mean } from "./descriptive";
import { fSf, tInv } from "./distributions";
import { invert, solve, type Matrix } from "./linalg";

export type ModelId =
  | "log_agonist_4pl"
  | "log_inhibitor_4pl"
  | "log_agonist_3pl"
  | "log_inhibitor_3pl"
  | "michaelis_menten"
  | "one_phase_decay"
  | "one_phase_association"
  | "straight_line"
  | "log_agonist_norm"
  | "log_inhibitor_norm"
  | "one_site_binding"
  | "specific_binding_hill"
  | "substrate_inhibition"
  | "exponential_growth"
  | "two_phase_decay"
  | "gaussian"
  | "boltzmann"
  | "polynomial2";

export interface ModelDef {
  id: ModelId;
  name: string;
  group: string;
  equation: string;
  params: string[];
  f: (x: number, p: number[]) => number;
  grad: (x: number, p: number[]) => number[];
  init: (x: number[], y: number[]) => number[];
  /** Inverse function for interpolation (Y → X), when available. */
  inverse?: (y: number, p: number[]) => number;
  /** Derived quantities computed from parameters (with CI from a log-transformed parameter when relevant). */
  derived?: (p: number[], ci: Array<[number, number]>) => Array<{ name: string; value: number; ci?: [number, number] }>;
}

const LN10 = Math.LN10;

function initSigmoid(x: number[], y: number[], hillSign: number): number[] {
  let ymin = Infinity;
  let ymax = -Infinity;
  for (const v of y) {
    if (v < ymin) ymin = v;
    if (v > ymax) ymax = v;
  }
  const half = (ymin + ymax) / 2;
  // X whose Y is closest to the half-maximal response (average of replicates)
  const byX = new Map<number, number[]>();
  x.forEach((xi, i) => {
    const a = byX.get(xi) ?? [];
    a.push(y[i]);
    byX.set(xi, a);
  });
  let bestX = mean(x);
  let best = Infinity;
  for (const [xi, ys] of byX) {
    const d = Math.abs(mean(ys) - half);
    if (d < best) {
      best = d;
      bestX = xi;
    }
  }
  // Determine direction from correlation of Y with X
  const mx = mean(x);
  const my = mean(y);
  let s = 0;
  for (let i = 0; i < x.length; i++) s += (x[i] - mx) * (y[i] - my);
  const sign = hillSign !== 0 ? hillSign : s >= 0 ? 1 : -1;
  return [ymin, ymax, bestX, sign];
}

function sigmoidDerived(p: number[], ci: Array<[number, number]>, label: string) {
  return [{ name: label, value: Math.pow(10, p[2]), ci: [Math.pow(10, ci[2][0]), Math.pow(10, ci[2][1])] as [number, number] }];
}

export const MODELS: Record<ModelId, ModelDef> = {
  log_agonist_4pl: {
    id: "log_agonist_4pl",
    name: "log(agonist) vs. response -- Variable slope (four parameters)",
    group: "Dose-response - Stimulation",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*HillSlope))",
    params: ["Bottom", "Top", "LogEC50", "HillSlope"],
    f: (x, [b, t, c, h]) => b + (t - b) / (1 + Math.pow(10, (c - x) * h)),
    grad: (x, [b, t, c, h]) => {
      const e = Math.pow(10, (c - x) * h);
      const d = 1 + e;
      const g = (t - b) * e * LN10 / (d * d);
      return [1 - 1 / d, 1 / d, -g * h, -g * (c - x)];
    },
    init: (x, y) => initSigmoid(x, y, 0),
    inverse: (y, [b, t, c, h]) => c - Math.log10((t - b) / (y - b) - 1) / h,
    derived: (p, ci) => sigmoidDerived(p, ci, "EC50"),
  },
  log_inhibitor_4pl: {
    id: "log_inhibitor_4pl",
    name: "log(inhibitor) vs. response -- Variable slope (four parameters)",
    group: "Dose-response - Inhibition",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^((LogIC50-X)*HillSlope))",
    params: ["Bottom", "Top", "LogIC50", "HillSlope"],
    f: (x, [b, t, c, h]) => b + (t - b) / (1 + Math.pow(10, (c - x) * h)),
    grad: (x, [b, t, c, h]) => {
      const e = Math.pow(10, (c - x) * h);
      const d = 1 + e;
      const g = (t - b) * e * LN10 / (d * d);
      return [1 - 1 / d, 1 / d, -g * h, -g * (c - x)];
    },
    init: (x, y) => {
      const p = initSigmoid(x, y, -1);
      return p;
    },
    inverse: (y, [b, t, c, h]) => c - Math.log10((t - b) / (y - b) - 1) / h,
    derived: (p, ci) => sigmoidDerived(p, ci, "IC50"),
  },
  log_agonist_3pl: {
    id: "log_agonist_3pl",
    name: "log(agonist) vs. response (three parameters, HillSlope = 1)",
    group: "Dose-response - Stimulation",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^(LogEC50-X))",
    params: ["Bottom", "Top", "LogEC50"],
    f: (x, [b, t, c]) => b + (t - b) / (1 + Math.pow(10, c - x)),
    grad: (x, [b, t, c]) => {
      const e = Math.pow(10, c - x);
      const d = 1 + e;
      return [1 - 1 / d, 1 / d, (-(t - b) * e * LN10) / (d * d)];
    },
    init: (x, y) => initSigmoid(x, y, 1).slice(0, 3),
    inverse: (y, [b, t, c]) => c - Math.log10((t - b) / (y - b) - 1),
    derived: (p, ci) => sigmoidDerived(p, ci, "EC50"),
  },
  log_inhibitor_3pl: {
    id: "log_inhibitor_3pl",
    name: "log(inhibitor) vs. response (three parameters, HillSlope = -1)",
    group: "Dose-response - Inhibition",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^(X-LogIC50))",
    params: ["Bottom", "Top", "LogIC50"],
    f: (x, [b, t, c]) => b + (t - b) / (1 + Math.pow(10, x - c)),
    grad: (x, [b, t, c]) => {
      const e = Math.pow(10, x - c);
      const d = 1 + e;
      return [1 - 1 / d, 1 / d, ((t - b) * e * LN10) / (d * d)];
    },
    init: (x, y) => initSigmoid(x, y, -1).slice(0, 3),
    inverse: (y, [b, t, c]) => c + Math.log10((t - b) / (y - b) - 1),
    derived: (p, ci) => sigmoidDerived(p, ci, "IC50"),
  },
  michaelis_menten: {
    id: "michaelis_menten",
    name: "Michaelis-Menten",
    group: "Enzyme kinetics",
    equation: "Y = Vmax*X/(Km + X)",
    params: ["Vmax", "Km"],
    f: (x, [v, k]) => (v * x) / (k + x),
    grad: (x, [v, k]) => [x / (k + x), (-v * x) / ((k + x) * (k + x))],
    init: (x, y) => {
      const vmax = Math.max(...y);
      // Km ≈ X at half Vmax
      let km = mean(x);
      let best = Infinity;
      x.forEach((xi, i) => {
        const d = Math.abs(y[i] - vmax / 2);
        if (d < best && xi > 0) {
          best = d;
          km = xi;
        }
      });
      return [vmax, km];
    },
    inverse: (y, [v, k]) => (y * k) / (v - y),
  },
  one_phase_decay: {
    id: "one_phase_decay",
    name: "One phase decay",
    group: "Exponential",
    equation: "Y = (Y0 - Plateau)*exp(-K*X) + Plateau",
    params: ["Y0", "Plateau", "K"],
    f: (x, [y0, pl, k]) => (y0 - pl) * Math.exp(-k * x) + pl,
    grad: (x, [y0, pl, k]) => {
      const e = Math.exp(-k * x);
      return [e, 1 - e, -(y0 - pl) * x * e];
    },
    init: (x, y) => {
      const i0 = x.indexOf(Math.min(...x));
      const iN = x.indexOf(Math.max(...x));
      const span = Math.max(...x) - Math.min(...x) || 1;
      return [y[i0], y[iN], 3 / span];
    },
    inverse: (y, [y0, pl, k]) => -Math.log((y - pl) / (y0 - pl)) / k,
    derived: (p, ci) => [
      { name: "Half-life", value: Math.LN2 / p[2], ci: [Math.LN2 / ci[2][1], Math.LN2 / ci[2][0]] },
      { name: "Tau", value: 1 / p[2], ci: [1 / ci[2][1], 1 / ci[2][0]] },
      { name: "Span", value: p[0] - p[1] },
    ],
  },
  one_phase_association: {
    id: "one_phase_association",
    name: "One phase association",
    group: "Exponential",
    equation: "Y = Y0 + (Plateau - Y0)*(1 - exp(-K*X))",
    params: ["Y0", "Plateau", "K"],
    f: (x, [y0, pl, k]) => y0 + (pl - y0) * (1 - Math.exp(-k * x)),
    grad: (x, [y0, pl, k]) => {
      const e = Math.exp(-k * x);
      return [e, 1 - e, (pl - y0) * x * e];
    },
    init: (x, y) => {
      const i0 = x.indexOf(Math.min(...x));
      const iN = x.indexOf(Math.max(...x));
      const span = Math.max(...x) - Math.min(...x) || 1;
      return [y[i0], y[iN], 3 / span];
    },
    inverse: (y, [y0, pl, k]) => -Math.log(1 - (y - y0) / (pl - y0)) / k,
    derived: (p, ci) => [
      { name: "Half-time", value: Math.LN2 / p[2], ci: [Math.LN2 / ci[2][1], Math.LN2 / ci[2][0]] },
      { name: "Tau", value: 1 / p[2], ci: [1 / ci[2][1], 1 / ci[2][0]] },
      { name: "Span", value: p[1] - p[0] },
    ],
  },
  straight_line: {
    id: "straight_line",
    name: "Straight line",
    group: "Lines",
    equation: "Y = YIntercept + Slope*X",
    params: ["YIntercept", "Slope"],
    f: (x, [a, b]) => a + b * x,
    grad: (x) => [1, x],
    init: (x, y) => {
      const mx = mean(x);
      const my = mean(y);
      let sxy = 0;
      let sxx = 0;
      x.forEach((xi, i) => ((sxy += (xi - mx) * (y[i] - my)), (sxx += (xi - mx) ** 2)));
      const b = sxy / sxx;
      return [my - b * mx, b];
    },
    inverse: (y, [a, b]) => (y - a) / b,
  },
  log_agonist_norm: {
    id: "log_agonist_norm",
    name: "log(agonist) vs. normalized response -- Variable slope",
    group: "Dose-response - Stimulation",
    equation: "Y = 100/(1+10^((LogEC50-X)*HillSlope))",
    params: ["LogEC50", "HillSlope"],
    f: (x, [c, h]) => 100 / (1 + Math.pow(10, (c - x) * h)),
    grad: numGrad((x, [c, h]) => 100 / (1 + Math.pow(10, (c - x) * h))),
    init: (x, y) => {
      const i = initSigmoid(x, y, 0);
      return [i[2], i[3]];
    },
    inverse: (y, [c, h]) => c - Math.log10(100 / y - 1) / h,
    derived: (p, ci) => [{ name: "EC50", value: Math.pow(10, p[0]), ci: [Math.pow(10, ci[0][0]), Math.pow(10, ci[0][1])] }],
  },
  log_inhibitor_norm: {
    id: "log_inhibitor_norm",
    name: "log(inhibitor) vs. normalized response -- Variable slope",
    group: "Dose-response - Inhibition",
    equation: "Y = 100/(1+10^((X-LogIC50)*HillSlope))",
    params: ["LogIC50", "HillSlope"],
    f: (x, [c, h]) => 100 / (1 + Math.pow(10, (x - c) * h)),
    grad: numGrad((x, [c, h]) => 100 / (1 + Math.pow(10, (x - c) * h))),
    init: (x, y) => {
      const i = initSigmoid(x, y, 0);
      return [i[2], Math.abs(i[3]) || 1];
    },
    inverse: (y, [c, h]) => c + Math.log10(100 / y - 1) / h,
    derived: (p, ci) => [{ name: "IC50", value: Math.pow(10, p[0]), ci: [Math.pow(10, ci[0][0]), Math.pow(10, ci[0][1])] }],
  },
  one_site_binding: {
    id: "one_site_binding",
    name: "One site -- Specific binding",
    group: "Binding - Saturation",
    equation: "Y = Bmax*X/(Kd + X)",
    params: ["Bmax", "Kd"],
    f: (x, [b, k]) => (b * x) / (k + x),
    grad: (x, [b, k]) => [x / (k + x), (-b * x) / (k + x) ** 2],
    init: (x, y) => [Math.max(...y) * 1.2, median(x)],
    inverse: (y, [b, k]) => (y * k) / (b - y),
  },
  specific_binding_hill: {
    id: "specific_binding_hill",
    name: "Specific binding with Hill slope",
    group: "Binding - Saturation",
    equation: "Y = Bmax*X^h/(Kd^h + X^h)",
    params: ["Bmax", "Kd", "h"],
    f: (x, [b, k, h]) => (b * Math.pow(x, h)) / (Math.pow(k, h) + Math.pow(x, h)),
    grad: numGrad((x, [b, k, h]) => (b * Math.pow(x, h)) / (Math.pow(k, h) + Math.pow(x, h))),
    init: (x, y) => [Math.max(...y) * 1.2, median(x), 1],
    inverse: (y, [b, k, h]) => k * Math.pow(y / (b - y), 1 / h),
  },
  substrate_inhibition: {
    id: "substrate_inhibition",
    name: "Substrate inhibition",
    group: "Enzyme kinetics",
    equation: "Y = Vmax*X/(Km + X*(1+X/Ki))",
    params: ["Vmax", "Km", "Ki"],
    f: (x, [v, km, ki]) => (v * x) / (km + x * (1 + x / ki)),
    grad: numGrad((x, [v, km, ki]) => (v * x) / (km + x * (1 + x / ki))),
    init: (x, y) => [Math.max(...y) * 1.5, median(x), Math.max(...x) * 2],
  },
  exponential_growth: {
    id: "exponential_growth",
    name: "Exponential growth",
    group: "Exponential",
    equation: "Y = Y0*exp(K*X)",
    params: ["Y0", "K"],
    f: (x, [y0, k]) => y0 * Math.exp(k * x),
    grad: (x, [y0, k]) => [Math.exp(k * x), y0 * x * Math.exp(k * x)],
    init: (x, y) => {
      const i0 = x.indexOf(Math.min(...x));
      const iN = x.indexOf(Math.max(...x));
      const span = x[iN] - x[i0] || 1;
      const y0 = Math.max(1e-9, Math.abs(y[i0]));
      return [y[i0] || 1, Math.log(Math.max(1e-9, Math.abs(y[iN])) / y0) / span];
    },
    inverse: (y, [y0, k]) => Math.log(y / y0) / k,
    derived: (p, ci) => [{ name: "Doubling time", value: Math.LN2 / p[1], ci: [Math.LN2 / ci[1][1], Math.LN2 / ci[1][0]] }],
  },
  two_phase_decay: {
    id: "two_phase_decay",
    name: "Two phase decay",
    group: "Exponential",
    equation: "Y = Plateau + SpanFast*exp(-KFast*X) + SpanSlow*exp(-KSlow*X)",
    params: ["Plateau", "SpanFast", "KFast", "SpanSlow", "KSlow"],
    f: (x, [pl, sf, kf, ss, ks]) => pl + sf * Math.exp(-kf * x) + ss * Math.exp(-ks * x),
    grad: (x, [, sf, kf, ss, ks]) => [1, Math.exp(-kf * x), -sf * x * Math.exp(-kf * x), Math.exp(-ks * x), -ss * x * Math.exp(-ks * x)],
    init: (x, y) => {
      const i0 = x.indexOf(Math.min(...x));
      const iN = x.indexOf(Math.max(...x));
      const span = Math.max(...x) - Math.min(...x) || 1;
      const sp = y[i0] - y[iN];
      return [y[iN], sp * 0.5, 10 / span, sp * 0.5, 1 / span];
    },
    derived: (p) => [
      { name: "Half-life (fast)", value: Math.LN2 / p[2] },
      { name: "Half-life (slow)", value: Math.LN2 / p[4] },
      { name: "Percent fast", value: (100 * p[1]) / (p[1] + p[3]) },
    ],
  },
  gaussian: {
    id: "gaussian",
    name: "Gaussian (bell-shaped)",
    group: "Distributions",
    equation: "Y = Amplitude*exp(-0.5*((X-Mean)/SD)^2)",
    params: ["Amplitude", "Mean", "SD"],
    f: (x, [a, m, sd]) => a * Math.exp(-0.5 * ((x - m) / sd) ** 2),
    grad: (x, [a, m, sd]) => {
      const z = (x - m) / sd;
      const e = Math.exp(-0.5 * z * z);
      return [e, (a * e * z) / sd, (a * e * z * z) / sd];
    },
    init: (x, y) => {
      const i = y.indexOf(Math.max(...y));
      const span = Math.max(...x) - Math.min(...x) || 1;
      return [y[i], x[i], span / 6];
    },
  },
  boltzmann: {
    id: "boltzmann",
    name: "Boltzmann sigmoid",
    group: "Sigmoidal",
    equation: "Y = Bottom + (Top-Bottom)/(1+exp((V50-X)/Slope))",
    params: ["Bottom", "Top", "V50", "Slope"],
    f: (x, [b, t, v, s]) => b + (t - b) / (1 + Math.exp((v - x) / s)),
    grad: numGrad((x, [b, t, v, s]) => b + (t - b) / (1 + Math.exp((v - x) / s))),
    init: (x, y) => {
      const i = initSigmoid(x, y, 0);
      const span = Math.max(...x) - Math.min(...x) || 1;
      return [i[0], i[1], i[2], (i[3] * span) / 10];
    },
  },
  polynomial2: {
    id: "polynomial2",
    name: "Second order polynomial (quadratic)",
    group: "Lines",
    equation: "Y = B0 + B1*X + B2*X^2",
    params: ["B0", "B1", "B2"],
    f: (x, [a, b, c]) => a + b * x + c * x * x,
    grad: (x) => [1, x, x * x],
    init: (_x, y) => [mean(y), 0, 0],
  },
};

/** Central-difference gradient for models without an analytic Jacobian. */
function numGrad(f: (x: number, p: number[]) => number) {
  return (x: number, p: number[]) =>
    p.map((v, i) => {
      const h = Math.max(1e-7, Math.abs(v) * 1e-6);
      const up = [...p];
      const dn = [...p];
      up[i] += h;
      dn[i] -= h;
      return (f(x, up) - f(x, dn)) / (2 * h);
    });
}

function median(x: number[]) {
  const s = [...x].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export interface FitResult {
  model: ModelId;
  converged: boolean;
  iterations: number;
  params: Array<{ name: string; value: number; se: number; ci: [number, number] }>;
  derived: Array<{ name: string; value: number; ci?: [number, number] }>;
  r2: number;
  ssRes: number;
  syx: number;
  df: number;
  n: number;
  covariance: Matrix;
  tcrit: number;
  values: number[];
  predict: (x: number) => number;
  /** 95% confidence band of the fitted curve at X. */
  band: (x: number) => [number, number];
  predictionBand: (x: number) => [number, number];
  inverse?: (y: number) => number;
  message?: string;
}

export interface FitOptions {
  /** Parameter constraints: fixed values by parameter name. */
  fixed?: Record<string, number>;
  initial?: number[];
  maxIter?: number;
  confidence?: number;
}

/** Fit a model by Levenberg–Marquardt least squares. */
export function fitCurve(modelId: ModelId, xIn: ReadonlyArray<number>, yIn: ReadonlyArray<number>, opts: FitOptions = {}): FitResult {
  const model = MODELS[modelId];
  const X: number[] = [];
  const Y: number[] = [];
  for (let i = 0; i < Math.min(xIn.length, yIn.length); i++) {
    if (Number.isFinite(xIn[i]) && Number.isFinite(yIn[i])) {
      X.push(xIn[i]);
      Y.push(yIn[i]);
    }
  }
  const n = X.length;
  const np = model.params.length;
  let p = opts.initial ? [...opts.initial] : model.init(X, Y);
  const fixedIdx = new Set<number>();
  if (opts.fixed) {
    model.params.forEach((name, i) => {
      if (opts.fixed && name in opts.fixed) {
        p[i] = opts.fixed[name];
        fixedIdx.add(i);
      }
    });
  }
  const free = model.params.map((_, i) => i).filter((i) => !fixedIdx.has(i));
  const k = free.length;

  const ssr = (pp: number[]) => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const r = Y[i] - model.f(X[i], pp);
      s += r * r;
    }
    return s;
  };

  let lambda = 1e-3;
  let cur = ssr(p);
  let converged = false;
  let iter = 0;
  const maxIter = opts.maxIter ?? 1000;
  let stall = 0;
  for (iter = 0; iter < maxIter; iter++) {
    // Build JᵀJ and Jᵀr for free parameters
    const JtJ: Matrix = Array.from({ length: k }, () => new Array(k).fill(0));
    const Jtr = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const g = model.grad(X[i], p);
      const r = Y[i] - model.f(X[i], p);
      for (let a = 0; a < k; a++) {
        const ga = g[free[a]];
        Jtr[a] += ga * r;
        for (let b = a; b < k; b++) JtJ[a][b] += ga * g[free[b]];
      }
    }
    for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) JtJ[a][b] = JtJ[b][a];

    let improved = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * Math.max(v, 1e-12) : v)));
      const delta = solve(A, Jtr);
      if (!delta || delta.some((d) => !Number.isFinite(d))) {
        lambda *= 10;
        continue;
      }
      const trial = [...p];
      free.forEach((idx, a) => (trial[idx] += delta[a]));
      const s = ssr(trial);
      if (Number.isFinite(s) && s <= cur) {
        const relChange = (cur - s) / Math.max(cur, 1e-300);
        const stepSmall = delta.every((d, a) => Math.abs(d) <= 1e-12 * (Math.abs(p[free[a]]) + 1e-12));
        p = trial;
        cur = s;
        lambda = Math.max(lambda / 10, 1e-15);
        improved = true;
        if (relChange < 1e-15 || stepSmall) stall++;
        else stall = 0;
        break;
      }
      lambda *= 10;
      if (lambda > 1e16) break;
    }
    if (!improved || stall >= 3) {
      converged = true;
      break;
    }
  }

  // Covariance matrix from final Jacobian
  const JtJ: Matrix = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let i = 0; i < n; i++) {
    const g = model.grad(X[i], p);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) JtJ[a][b] += g[free[a]] * g[free[b]];
  }
  const inv = invert(JtJ);
  const df = n - k;
  const s2 = cur / df;
  const conf = opts.confidence ?? 0.95;
  const tcrit = tInv(1 - (1 - conf) / 2, df);
  const cov: Matrix = Array.from({ length: np }, () => new Array(np).fill(0));
  if (inv) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) cov[free[a]][free[b]] = inv[a][b] * s2;
  const params = model.params.map((name, i) => {
    const se = fixedIdx.has(i) ? 0 : Math.sqrt(cov[i][i]);
    return { name, value: p[i], se, ci: [p[i] - tcrit * se, p[i] + tcrit * se] as [number, number] };
  });

  const my = mean(Y);
  let sst = 0;
  for (const v of Y) sst += (v - my) ** 2;
  const predict = (x: number) => model.f(x, p);
  const bandHalf = (x: number, extra: number) => {
    const g = model.grad(x, p);
    let v = 0;
    for (let a = 0; a < np; a++) for (let b = 0; b < np; b++) v += g[a] * cov[a][b] * g[b];
    return tcrit * Math.sqrt(Math.max(0, v + extra));
  };
  const fitted = [...p];
  return {
    model: modelId,
    converged: converged && !!inv,
    iterations: iter,
    params,
    derived: model.derived ? model.derived(p, params.map((q) => q.ci)) : [],
    r2: 1 - cur / sst,
    ssRes: cur,
    syx: Math.sqrt(s2),
    df,
    n,
    covariance: cov,
    tcrit,
    values: fitted,
    predict,
    band: (x) => {
      const h = bandHalf(x, 0);
      const y = predict(x);
      return [y - h, y + h];
    },
    predictionBand: (x) => {
      const h = bandHalf(x, s2);
      const y = predict(x);
      return [y - h, y + h];
    },
    inverse: model.inverse ? (y: number) => model.inverse!(y, fitted) : undefined,
    message: inv ? undefined : "Ambiguous fit: covariance matrix is singular",
  };
}

// ------------------------------------------------------------------ global fits & comparisons

export interface GlobalFit {
  converged: boolean;
  ss: number;
  df: number;
  n: number;
  /** Per data set: parameter values and SE. */
  sets: Array<{ values: number[]; se: number[]; predict: (x: number) => number; band: (x: number) => [number, number] }>;
  shared: string[];
}

/**
 * Fit one model to several data sets at once, sharing the named parameters
 * (global fitting). Levenberg–Marquardt on the combined parameter vector.
 */
export function fitGlobal(modelId: ModelId, sets: Array<{ x: number[]; y: number[] }>, shared: string[], conf = 0.95): GlobalFit {
  const model = MODELS[modelId];
  const np = model.params.length;
  const K = sets.length;
  const isShared = model.params.map((n) => shared.includes(n));
  // slot[k][j] = index in the combined vector
  const slot: number[][] = Array.from({ length: K }, () => new Array(np).fill(0));
  let m = 0;
  for (let j = 0; j < np; j++) {
    if (isShared[j]) {
      for (let k = 0; k < K; k++) slot[k][j] = m;
      m++;
    } else for (let k = 0; k < K; k++) slot[k][j] = m++;
  }
  // Initial values from separate fits
  const sep = sets.map((s) => fitCurve(modelId, s.x, s.y));
  let theta = new Array(m).fill(0);
  for (let j = 0; j < np; j++) {
    if (isShared[j]) theta[slot[0][j]] = sep.reduce((a, f) => a + f.values[j], 0) / K;
    else sep.forEach((f, k) => (theta[slot[k][j]] = f.values[j]));
  }
  const pk = (th: number[], k: number) => slot[k].map((i) => th[i]);
  const pts: Array<{ k: number; x: number; y: number }> = [];
  sets.forEach((s, k) => s.x.forEach((x, i) => Number.isFinite(x) && Number.isFinite(s.y[i]) && pts.push({ k, x, y: s.y[i] })));
  const ssr = (th: number[]) => pts.reduce((a, q) => a + (q.y - model.f(q.x, pk(th, q.k))) ** 2, 0);
  const jtj = (th: number[]) => {
    const A: Matrix = Array.from({ length: m }, () => new Array(m).fill(0));
    const g = new Array(m).fill(0);
    for (const q of pts) {
      const p = pk(th, q.k);
      const gr = model.grad(q.x, p);
      const r = q.y - model.f(q.x, p);
      const full = new Array(m).fill(0);
      gr.forEach((v, j) => (full[slot[q.k][j]] += v));
      for (let a = 0; a < m; a++) {
        if (!full[a]) continue;
        g[a] += full[a] * r;
        for (let b = 0; b < m; b++) A[a][b] += full[a] * full[b];
      }
    }
    return { A, g };
  };
  let cur = ssr(theta);
  let lambda = 1e-3;
  let converged = false;
  for (let it = 0, stall = 0; it < 2000; it++) {
    const { A, g } = jtj(theta);
    let improved = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      const M = A.map((row, a) => row.map((v, b) => (a === b ? v + lambda * Math.max(v, 1e-12) : v)));
      const d = solve(M, g);
      if (!d || d.some((v) => !Number.isFinite(v))) {
        lambda *= 10;
        continue;
      }
      const trial = theta.map((v, i) => v + d[i]);
      const s = ssr(trial);
      if (Number.isFinite(s) && s <= cur) {
        if ((cur - s) / Math.max(cur, 1e-300) < 1e-14) stall++;
        else stall = 0;
        theta = trial;
        cur = s;
        lambda = Math.max(lambda / 10, 1e-15);
        improved = true;
        break;
      }
      lambda *= 10;
    }
    if (!improved || stall >= 3) {
      converged = true;
      break;
    }
  }
  const n = pts.length;
  const df = n - m;
  const s2 = cur / df;
  const inv = invert(jtj(theta).A);
  const cov = inv ? inv.map((r) => r.map((v) => v * s2)) : null;
  const tcrit = tInv(1 - (1 - conf) / 2, Math.max(1, df));
  return {
    converged: converged && !!inv,
    ss: cur,
    df,
    n,
    shared,
    sets: sets.map((_, k) => {
      const p = pk(theta, k);
      const se = slot[k].map((i) => (cov ? Math.sqrt(cov[i][i]) : NaN));
      return {
        values: p,
        se,
        predict: (x: number) => model.f(x, p),
        band: (x: number) => {
          const y = model.f(x, p);
          if (!cov) return [y, y];
          const gr = model.grad(x, p);
          const full = new Array(m).fill(0);
          gr.forEach((v, j) => (full[slot[k][j]] += v));
          let v = 0;
          for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) v += full[a] * cov[a][b] * full[b];
          const h = tcrit * Math.sqrt(Math.max(0, v));
          return [y - h, y + h];
        },
      };
    }),
  };
}

/** Extra sum-of-squares F test (simpler model 1 vs. more complex model 2). */
export function extraSSFTest(ss1: number, df1: number, ss2: number, df2: number) {
  const f = (ss1 - ss2) / (df1 - df2) / (ss2 / df2);
  return { f, dfn: df1 - df2, dfd: df2, p: df1 > df2 ? fSf(Math.max(0, f), df1 - df2, df2) : NaN };
}

/** Akaike's corrected criterion for a least-squares fit with k fitted parameters. */
export function aicc(ss: number, n: number, k: number): number {
  const K = k + 1;
  return n * Math.log(ss / n) + 2 * K + (2 * K * (K + 1)) / (n - K - 1);
}

/** Compare two AICc values: probability that model 2 is correct. */
export function aiccCompare(a1: number, a2: number) {
  const d = a2 - a1;
  const p2 = 1 / (1 + Math.exp(0.5 * d)); // same as e^(-d/2) / (1 + e^(-d/2)) without overflow
  return { delta: d, prob2: p2, prob1: 1 - p2 };
}
