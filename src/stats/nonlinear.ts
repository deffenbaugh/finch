/**
 * Nonlinear least-squares regression with the Levenberg–Marquardt
 * algorithm (Marquardt diagonal scaling, analytic Jacobians), asymptotic
 * standard errors, 95% confidence intervals, and confidence bands by the
 * delta method — the standard quantities reported for a curve fit.
 */
import { mean, percentile } from "./descriptive";
import { fSf, tInv, tTwoTailed } from "./distributions";
import { invert, leastSquares, solve, type Matrix } from "./linalg";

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
  | "polynomial2"
  | "exponential_plateau"
  | "two_phase_association"
  | "gompertz"
  | "logistic_growth"
  | "weibull"
  | "asymmetric_5pl"
  | "biphasic"
  | "bell_shaped"
  | "operational_agonist"
  | "competitive_ki"
  | "one_site_total"
  | "two_site_binding"
  | "allosteric_sigmoidal"
  | "lorentzian"
  | "two_gaussians"
  | "polynomial3"
  | "polynomial4"
  | "sine_wave"
  | "power_law";

export interface ModelDef {
  id: ModelId;
  name: string;
  group: string;
  equation: string;
  params: string[];
  f: (x: number, p: number[]) => number;
  grad: (x: number, p: number[]) => number[];
  /** Automatic initial values. `fixed[i]` holds the value of parameter i when the user fixed it. */
  init: (x: number[], y: number[], fixed?: Array<number | undefined>) => number[];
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

/**
 * Confidence interval of c/k (half-life, tau, doubling time) from the CI of the
 * rate constant k. When the CI of k includes 0, c/k is unbounded on that side,
 * so the bound is reported as ±Infinity (lower ≤ upper always holds).
 */
export function reciprocalCI(c: number, k: number, [lo, hi]: [number, number]): [number, number] {
  if (![k, lo, hi].every(Number.isFinite)) return [NaN, NaN];
  if (lo > 0 || hi < 0) return [c / hi, c / lo];
  if (k > 0) return [hi > 0 ? c / hi : 0, Infinity];
  if (k < 0) return [-Infinity, lo < 0 ? c / lo : 0];
  return [-Infinity, Infinity];
}

function sigmoidDerived(p: number[], ci: Array<[number, number]>, label: string) {
  return [{ name: label, value: Math.pow(10, p[2]), ci: [Math.pow(10, ci[2][0]), Math.pow(10, ci[2][1])] as [number, number] }];
}

export const MODELS: Record<ModelId, ModelDef> = {
  log_agonist_4pl: {
    id: "log_agonist_4pl",
    name: "Four-parameter logistic (increasing, log dose)",
    group: "Dose–response, increasing",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*nH))",
    params: ["Bottom", "Top", "LogEC50", "nH"],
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
    name: "Four-parameter logistic (decreasing, log dose)",
    group: "Dose–response, decreasing",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^((LogIC50-X)*nH))",
    params: ["Bottom", "Top", "LogIC50", "nH"],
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
    name: "Three-parameter logistic (increasing, log dose, nH = 1)",
    group: "Dose–response, increasing",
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
    name: "Three-parameter logistic (decreasing, log dose, nH = −1)",
    group: "Dose–response, decreasing",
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
    name: "Michaelis–Menten",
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
    name: "Single exponential decay",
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
      { name: "Half-life", value: Math.LN2 / p[2], ci: reciprocalCI(Math.LN2, p[2], ci[2]) },
      { name: "Tau", value: 1 / p[2], ci: reciprocalCI(1, p[2], ci[2]) },
      { name: "Span", value: p[0] - p[1] },
    ],
  },
  one_phase_association: {
    id: "one_phase_association",
    name: "Single exponential rise to a plateau",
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
      { name: "Half-time", value: Math.LN2 / p[2], ci: reciprocalCI(Math.LN2, p[2], ci[2]) },
      { name: "Tau", value: 1 / p[2], ci: reciprocalCI(1, p[2], ci[2]) },
      { name: "Span", value: p[1] - p[0] },
    ],
  },
  straight_line: {
    id: "straight_line",
    name: "Straight line",
    group: "Lines",
    equation: "Y = Intercept + Slope*X",
    params: ["Intercept", "Slope"],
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
    name: "Two-parameter logistic (increasing 0 to 100%, log dose)",
    group: "Dose–response, increasing",
    equation: "Y = 100/(1+10^((LogEC50-X)*nH))",
    params: ["LogEC50", "nH"],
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
    name: "Two-parameter logistic (decreasing 100 to 0%, log dose)",
    group: "Dose–response, decreasing",
    equation: "Y = 100/(1+10^((X-LogIC50)*nH))",
    params: ["LogIC50", "nH"],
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
    name: "Saturation binding, one site (specific)",
    group: "Receptor binding: saturation",
    equation: "Y = Bmax*X/(Kd + X)",
    params: ["Bmax", "Kd"],
    f: (x, [b, k]) => (b * x) / (k + x),
    grad: (x, [b, k]) => [x / (k + x), (-b * x) / (k + x) ** 2],
    init: (x, y) => [Math.max(...y) * 1.2, median(x)],
    inverse: (y, [b, k]) => (y * k) / (b - y),
  },
  specific_binding_hill: {
    id: "specific_binding_hill",
    name: "Saturation binding with Hill coefficient (specific)",
    group: "Receptor binding: saturation",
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
    derived: (p, ci) => [{ name: "Doubling time", value: Math.LN2 / p[1], ci: reciprocalCI(Math.LN2, p[1], ci[1]) }],
  },
  two_phase_decay: {
    id: "two_phase_decay",
    name: "Double exponential decay",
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
    name: "Quadratic polynomial",
    group: "Lines",
    equation: "Y = B0 + B1*X + B2*X^2",
    params: ["B0", "B1", "B2"],
    f: (x, [a, b, c]) => a + b * x + c * x * x,
    grad: (x) => [1, x, x * x],
    init: (x, y) => polyInit(x, y, 2),
  },
  exponential_plateau: {
    id: "exponential_plateau",
    name: "Monomolecular growth (exponential approach to a maximum)",
    group: "Exponential",
    equation: "Y = YM - (YM-Y0)*exp(-K*X)",
    params: ["Y0", "YM", "K"],
    f: (x, [y0, ym, k]) => ym - (ym - y0) * Math.exp(-k * x),
    grad: (x, [y0, ym, k]) => {
      const e = Math.exp(-k * x);
      return [e, 1 - e, (ym - y0) * x * e];
    },
    init: (x, y) => {
      const s = ends(x, y);
      return [s.yFirst, s.yLast, 3 / s.span];
    },
    derived: (p, ci) => [{ name: "Half-time", value: Math.LN2 / p[2], ci: reciprocalCI(Math.LN2, p[2], ci[2]) }],
  },
  two_phase_association: {
    id: "two_phase_association",
    name: "Double exponential rise to a plateau",
    group: "Exponential",
    equation: "Y = Y0 + (Plateau-Y0)*PercentFast/100*(1-exp(-KFast*X)) + (Plateau-Y0)*(1-PercentFast/100)*(1-exp(-KSlow*X))",
    params: ["Y0", "Plateau", "PercentFast", "KFast", "KSlow"],
    f: (x, [y0, pl, pf, kf, ks]) => y0 + (pl - y0) * (pf / 100) * (1 - Math.exp(-kf * x)) + (pl - y0) * (1 - pf / 100) * (1 - Math.exp(-ks * x)),
    grad: (x, [y0, pl, pf, kf, ks]) => {
      const ef = Math.exp(-kf * x);
      const es = Math.exp(-ks * x);
      const q = pf / 100;
      const mix = q * (1 - ef) + (1 - q) * (1 - es);
      return [1 - mix, mix, ((pl - y0) * ((1 - ef) - (1 - es))) / 100, (pl - y0) * q * x * ef, (pl - y0) * (1 - q) * x * es];
    },
    init: (x, y) => {
      const s = ends(x, y);
      return [s.yFirst, s.yLast, 50, 10 / s.span, 1 / s.span];
    },
    derived: (p, ci) => [
      { name: "Half-time (fast)", value: Math.LN2 / p[3], ci: reciprocalCI(Math.LN2, p[3], ci[3]) },
      { name: "Half-time (slow)", value: Math.LN2 / p[4], ci: reciprocalCI(Math.LN2, p[4], ci[4]) },
    ],
  },
  gompertz: {
    id: "gompertz",
    name: "Gompertz growth",
    group: "Growth",
    equation: "Y = YM*(Y0/YM)^(exp(-K*X))",
    params: ["YM", "Y0", "K"],
    f: (x, [ym, y0, k]) => ym * Math.pow(y0 / ym, Math.exp(-k * x)),
    grad: numGrad((x, [ym, y0, k]) => ym * Math.pow(y0 / ym, Math.exp(-k * x))),
    init: (x, y) => {
      const s = ends(x, y);
      const ym = s.yMax * 1.05;
      const y0 = Math.max(s.yFirst, ym * 1e-3);
      // ln(ln(Y/YM)/ln(Y0/YM)) = −K·X
      const u: number[] = [];
      const v: number[] = [];
      x.forEach((xi, i) => {
        const r = Math.log(y[i] / ym) / Math.log(y0 / ym);
        if (r > 0 && Number.isFinite(Math.log(r))) {
          u.push(xi - s.xMin);
          v.push(Math.log(r));
        }
      });
      const k = u.length >= 2 ? -lineFit(u, v)[1] : 3 / s.span;
      return [ym, y0, k > 0 ? k : 3 / s.span];
    },
  },
  logistic_growth: {
    id: "logistic_growth",
    name: "Logistic growth",
    group: "Growth",
    equation: "Y = YM*Y0/((YM-Y0)*exp(-K*X) + Y0)",
    params: ["YM", "Y0", "K"],
    f: (x, [ym, y0, k]) => (ym * y0) / ((ym - y0) * Math.exp(-k * x) + y0),
    grad: (x, [ym, y0, k]) => {
      const e = Math.exp(-k * x);
      const d = (ym - y0) * e + y0;
      return [(y0 * d - ym * y0 * e) / (d * d), (ym * d - ym * y0 * (1 - e)) / (d * d), (ym * y0 * (ym - y0) * x * e) / (d * d)];
    },
    init: (x, y) => {
      const s = ends(x, y);
      const ym = s.yMax * 1.05;
      // logit(Y/YM) = ln(Y0/(YM−Y0)) + K·X
      const u: number[] = [];
      const v: number[] = [];
      x.forEach((xi, i) => {
        if (y[i] > 0 && y[i] < ym) {
          u.push(xi);
          v.push(Math.log(y[i] / (ym - y[i])));
        }
      });
      if (u.length < 2) return [ym, Math.max(s.yFirst, ym * 0.01), 3 / s.span];
      const [a, b] = lineFit(u, v);
      return [ym, ym / (1 + Math.exp(-a)), b];
    },
  },
  weibull: {
    id: "weibull",
    name: "Weibull (cumulative) growth",
    group: "Growth",
    equation: "Y = Bottom + (Top-Bottom)*(1-exp(-(X/Scale)^Shape))",
    params: ["Bottom", "Top", "Scale", "Shape"],
    f: (x, [b, t, sc, sh]) => b + (t - b) * (1 - Math.exp(-Math.pow(Math.max(x, 0) / sc, sh))),
    grad: numGrad((x, [b, t, sc, sh]) => b + (t - b) * (1 - Math.exp(-Math.pow(Math.max(x, 0) / sc, sh)))),
    init: (x, y) => {
      const s = ends(x, y);
      const lo = s.yFirst;
      const hi = s.yLast;
      const u: number[] = [];
      const v: number[] = [];
      x.forEach((xi, i) => {
        const fr = (y[i] - lo) / (hi - lo);
        if (xi > 0 && fr > 0.02 && fr < 0.98) {
          u.push(Math.log(xi));
          v.push(Math.log(-Math.log(1 - fr)));
        }
      });
      if (u.length < 2) return [lo, hi, median(x.filter((v2) => v2 > 0)) || 1, 2];
      const [a, b] = lineFit(u, v);
      return [lo, hi, Math.exp(-a / b), b];
    },
  },
  asymmetric_5pl: {
    id: "asymmetric_5pl",
    name: "Five-parameter logistic (asymmetric, log dose)",
    group: "Dose–response, other shapes",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^((LogXb-X)*nH))^S",
    params: ["Bottom", "Top", "LogXb", "nH", "S"],
    f: (x, [b, t, c, h, s]) => b + (t - b) / Math.pow(1 + Math.pow(10, (c - x) * h), s),
    grad: numGrad((x, [b, t, c, h, s]) => b + (t - b) / Math.pow(1 + Math.pow(10, (c - x) * h), s)),
    init: (x, y) => [...initSigmoid(x, y, 0), 1],
    derived: (p) => {
      const logEC50 = p[2] - Math.log10(Math.pow(2, 1 / p[4]) - 1) / p[3];
      return [
        { name: "LogEC50", value: logEC50 },
        { name: "EC50", value: Math.pow(10, logEC50) },
      ];
    },
  },
  biphasic: {
    id: "biphasic",
    name: "Biphasic dose-response (log X)",
    group: "Dose–response, other shapes",
    equation: "Y = Bottom + (Top-Bottom)*Frac/(1+10^((LogEC50_1-X)*nH1)) + (Top-Bottom)*(1-Frac)/(1+10^((LogEC50_2-X)*nH2))",
    params: ["Bottom", "Top", "Frac", "LogEC50_1", "nH1", "LogEC50_2", "nH2"],
    f: (x, [b, t, fr, c1, h1, c2, h2]) => b + ((t - b) * fr) / (1 + Math.pow(10, (c1 - x) * h1)) + ((t - b) * (1 - fr)) / (1 + Math.pow(10, (c2 - x) * h2)),
    grad: numGrad((x, [b, t, fr, c1, h1, c2, h2]) => b + ((t - b) * fr) / (1 + Math.pow(10, (c1 - x) * h1)) + ((t - b) * (1 - fr)) / (1 + Math.pow(10, (c2 - x) * h2))),
    init: (x, y) => {
      const [b, t, , h] = initSigmoid(x, y, 0);
      const s = ends(x, y);
      return [b, t, 0.5, s.xMin + s.span / 4, h, s.xMin + (3 * s.span) / 4, h];
    },
  },
  bell_shaped: {
    id: "bell_shaped",
    name: "Bell-shaped dose-response (log X)",
    group: "Dose–response, other shapes",
    equation: "Y = Dip + (Plateau1-Dip)/(1+10^((X-LogEC50_1)*nH1)) + (Plateau2-Dip)/(1+10^((LogEC50_2-X)*nH2))",
    params: ["Dip", "Plateau1", "Plateau2", "LogEC50_1", "nH1", "LogEC50_2", "nH2"],
    f: (x, [d, p1, p2, c1, h1, c2, h2]) => d + (p1 - d) / (1 + Math.pow(10, (x - c1) * h1)) + (p2 - d) / (1 + Math.pow(10, (c2 - x) * h2)),
    grad: numGrad((x, [d, p1, p2, c1, h1, c2, h2]) => d + (p1 - d) / (1 + Math.pow(10, (x - c1) * h1)) + (p2 - d) / (1 + Math.pow(10, (c2 - x) * h2))),
    init: (x, y) => {
      const s = ends(x, y);
      // the dip (or peak) is the value farthest from the two ends
      const base = (s.yFirst + s.yLast) / 2;
      let k = 0;
      y.forEach((v, i) => Math.abs(v - base) > Math.abs(y[k] - base) && (k = i));
      const xm = x[k];
      return [y[k], s.yFirst, s.yLast, (s.xMin + xm) / 2, 1, (xm + s.xMax) / 2, 1];
    },
  },
  operational_agonist: {
    id: "operational_agonist",
    name: "Black–Leff operational model (log dose; fix Emax)",
    group: "Dose–response, other shapes",
    equation: "Y = Basal + (Emax-Basal)/(1+((10^LogKA+10^X)/(10^(LogTau+X)))^n)",
    params: ["LogKA", "LogTau", "Basal", "Emax", "n"],
    f: (x, [ka, tau, basal, emax, n]) => basal + (emax - basal) / (1 + Math.pow((Math.pow(10, ka) + Math.pow(10, x)) / Math.pow(10, tau + x), n)),
    grad: numGrad((x, [ka, tau, basal, emax, n]) => basal + (emax - basal) / (1 + Math.pow((Math.pow(10, ka) + Math.pow(10, x)) / Math.pow(10, tau + x), n))),
    init: (x, y, fixed) => {
      const [b, t, c] = initSigmoid(x, y, 1);
      // with n = 1: Top − Basal = (Emax − Basal)·τ/(1+τ) and EC50 = KA/(1+τ)
      let emax = fixed?.[3] ?? b + (t - b) * 1.25;
      if (!((emax - b) / (t - b) > 1.0001)) emax = b + (t - b) * 1.25;
      const tau = (t - b) / (emax - t);
      return [c + Math.log10(1 + tau), Math.log10(tau), b, emax, 1];
    },
  },
  competitive_ki: {
    id: "competitive_ki",
    name: "Competition binding, one site (Ki by Cheng–Prusoff; fix LigandConc and LigandKd)",
    group: "Receptor binding: competition",
    equation: "Y = Bottom + (Top-Bottom)/(1+10^(X-log10(10^LogKi*(1+LigandConc/LigandKd))))",
    params: ["Bottom", "Top", "LogKi", "LigandConc", "LigandKd"],
    f: (x, [b, t, ki, l, kd]) => b + (t - b) / (1 + Math.pow(10, x - (ki + Math.log10(1 + l / kd)))),
    grad: numGrad((x, [b, t, ki, l, kd]) => b + (t - b) / (1 + Math.pow(10, x - (ki + Math.log10(1 + l / kd))))),
    init: (x, y, fixed) => {
      const [b, t, c] = initSigmoid(x, y, -1);
      const l = fixed?.[3] ?? 1;
      const kd = fixed?.[4] ?? 1;
      return [b, t, c - Math.log10(1 + l / kd), l, kd];
    },
    derived: (p, ci) => [{ name: "Ki", value: Math.pow(10, p[2]), ci: [Math.pow(10, ci[2][0]), Math.pow(10, ci[2][1])] }],
  },
  one_site_total: {
    id: "one_site_total",
    name: "Saturation binding, one site (total = specific + nonspecific)",
    group: "Receptor binding: saturation",
    equation: "Y = Bmax*X/(Kd+X) + NS*X + Background",
    params: ["Bmax", "Kd", "NS", "Background"],
    f: (x, [bm, kd, ns, bg]) => (bm * x) / (kd + x) + ns * x + bg,
    grad: (x, [bm, kd]) => [x / (kd + x), (-bm * x) / (kd + x) ** 2, x, 1],
    init: (x, y) => {
      const s = ends(x, y);
      // the top third of X is mostly the nonspecific line
      const cut = s.xMin + (2 * s.span) / 3;
      const u = x.filter((v) => v >= cut);
      const v = y.filter((_, i) => x[i] >= cut);
      const ns = u.length >= 2 && new Set(u).size >= 2 ? Math.max(0, lineFit(u, v)[1]) : 0;
      const bg = Math.min(s.yFirst, s.yMin);
      return [Math.max(s.yMax - ns * s.xMax - bg, 1e-9), median(x), ns, bg];
    },
  },
  two_site_binding: {
    id: "two_site_binding",
    name: "Saturation binding, two sites (specific)",
    group: "Receptor binding: saturation",
    equation: "Y = BmaxHi*X/(KdHi+X) + BmaxLo*X/(KdLo+X)",
    params: ["BmaxHi", "KdHi", "BmaxLo", "KdLo"],
    f: (x, [b1, k1, b2, k2]) => (b1 * x) / (k1 + x) + (b2 * x) / (k2 + x),
    grad: (x, [b1, k1, b2, k2]) => [x / (k1 + x), (-b1 * x) / (k1 + x) ** 2, x / (k2 + x), (-b2 * x) / (k2 + x) ** 2],
    init: (x, y) => {
      const s = ends(x, y);
      const pos = x.filter((v) => v > 0).sort((a, b) => a - b);
      const q = (f: number) => pos[Math.min(pos.length - 1, Math.floor(f * pos.length))] ?? 1;
      return [s.yMax * 0.5, q(0.1), s.yMax * 0.7, q(0.7)];
    },
  },
  allosteric_sigmoidal: {
    id: "allosteric_sigmoidal",
    name: "Hill equation (cooperative enzyme)",
    group: "Enzyme kinetics",
    equation: "Y = Vmax*X^h/(Khalf^h + X^h)",
    params: ["Vmax", "Khalf", "h"],
    f: (x, [v, k, h]) => (v * Math.pow(x, h)) / (Math.pow(k, h) + Math.pow(x, h)),
    grad: numGrad((x, [v, k, h]) => (v * Math.pow(x, h)) / (Math.pow(k, h) + Math.pow(x, h))),
    init: (x, y) => {
      const vmax = Math.max(...y) * 1.1;
      let k = median(x);
      let best = Infinity;
      x.forEach((xi, i) => {
        const d = Math.abs(y[i] - vmax / 2);
        if (xi > 0 && d < best) {
          best = d;
          k = xi;
        }
      });
      return [vmax, k, 1.5];
    },
  },
  lorentzian: {
    id: "lorentzian",
    name: "Lorentzian",
    group: "Distributions",
    equation: "Y = Amplitude/(1+((X-Center)/Width)^2)",
    params: ["Amplitude", "Center", "Width"],
    f: (x, [a, c, w]) => a / (1 + ((x - c) / w) ** 2),
    grad: (x, [a, c, w]) => {
      const z = (x - c) / w;
      const d = 1 + z * z;
      return [1 / d, (2 * a * z) / (w * d * d), (2 * a * z * z) / (w * d * d)];
    },
    init: (x, y) => {
      const pk = peakInit(x, y);
      return [pk.height, pk.center, pk.halfWidth];
    },
  },
  two_gaussians: {
    id: "two_gaussians",
    name: "Sum of two Gaussians",
    group: "Distributions",
    equation: "Y = Amplitude1*exp(-0.5*((X-Mean1)/SD1)^2) + Amplitude2*exp(-0.5*((X-Mean2)/SD2)^2)",
    params: ["Amplitude1", "Mean1", "SD1", "Amplitude2", "Mean2", "SD2"],
    f: (x, [a1, m1, s1, a2, m2, s2]) => a1 * Math.exp(-0.5 * ((x - m1) / s1) ** 2) + a2 * Math.exp(-0.5 * ((x - m2) / s2) ** 2),
    grad: (x, [a1, m1, s1, a2, m2, s2]) => {
      const z1 = (x - m1) / s1;
      const e1 = Math.exp(-0.5 * z1 * z1);
      const z2 = (x - m2) / s2;
      const e2 = Math.exp(-0.5 * z2 * z2);
      return [e1, (a1 * e1 * z1) / s1, (a1 * e1 * z1 * z1) / s1, e2, (a2 * e2 * z2) / s2, (a2 * e2 * z2 * z2) / s2];
    },
    init: (x, y) => {
      const ord = x.map((_, i) => i).sort((a, b) => x[a] - x[b]);
      const xs = ord.map((i) => x[i]);
      const ys = ord.map((i) => y[i]);
      const span = xs[xs.length - 1] - xs[0] || 1;
      // the highest point, then the highest local maximum well away from it
      let i1 = 0;
      ys.forEach((v, i) => v > ys[i1] && (i1 = i));
      let i2 = -1;
      for (let i = 0; i < xs.length; i++) {
        if (Math.abs(xs[i] - xs[i1]) < span / 8) continue;
        const local = (i === 0 || ys[i] >= ys[i - 1]) && (i === xs.length - 1 || ys[i] >= ys[i + 1]);
        if (local && (i2 < 0 || ys[i] > ys[i2])) i2 = i;
      }
      if (i2 < 0) i2 = xs[i1] - xs[0] > xs[xs.length - 1] - xs[i1] ? 0 : xs.length - 1;
      const sd = Math.abs(xs[i2] - xs[i1]) / 4 || span / 10;
      return [ys[i1], xs[i1], sd, ys[i2], xs[i2], sd];
    },
  },
  polynomial3: {
    id: "polynomial3",
    name: "Cubic polynomial",
    group: "Lines",
    equation: "Y = B0 + B1*X + B2*X^2 + B3*X^3",
    params: ["B0", "B1", "B2", "B3"],
    f: (x, b) => b[0] + x * (b[1] + x * (b[2] + x * b[3])),
    grad: (x) => [1, x, x * x, x * x * x],
    init: (x, y) => polyInit(x, y, 3),
  },
  polynomial4: {
    id: "polynomial4",
    name: "Quartic polynomial",
    group: "Lines",
    equation: "Y = B0 + B1*X + B2*X^2 + B3*X^3 + B4*X^4",
    params: ["B0", "B1", "B2", "B3", "B4"],
    f: (x, b) => b[0] + x * (b[1] + x * (b[2] + x * (b[3] + x * b[4]))),
    grad: (x) => [1, x, x * x, x ** 3, x ** 4],
    init: (x, y) => polyInit(x, y, 4),
  },
  sine_wave: {
    id: "sine_wave",
    name: "Sine wave",
    group: "Periodic",
    equation: "Y = Baseline + Amplitude*sin(2*pi*X/Wavelength + PhaseShift)",
    params: ["Baseline", "Amplitude", "Wavelength", "PhaseShift"],
    f: (x, [b, a, w, ph]) => b + a * Math.sin((2 * Math.PI * x) / w + ph),
    grad: (x, [, a, w, ph]) => {
      const arg = (2 * Math.PI * x) / w + ph;
      return [1, Math.sin(arg), (-a * Math.cos(arg) * 2 * Math.PI * x) / (w * w), a * Math.cos(arg)];
    },
    init: (x, y) => sineInit(x, y),
  },
  power_law: {
    id: "power_law",
    name: "Power law",
    group: "Lines",
    equation: "Y = A*X^B",
    params: ["A", "B"],
    f: (x, [a, b]) => a * Math.pow(x, b),
    grad: (x, [a, b]) => [Math.pow(x, b), x > 0 ? a * Math.pow(x, b) * Math.log(x) : 0],
    init: (x, y) => {
      const u: number[] = [];
      const v: number[] = [];
      x.forEach((xi, i) => xi > 0 && y[i] !== 0 && (u.push(Math.log(xi)), v.push(Math.log(Math.abs(y[i])))));
      if (u.length < 2) return [1, 1];
      const [a, b] = lineFit(u, v);
      const sign = y.reduce((s, q) => s + q, 0) < 0 ? -1 : 1;
      return [sign * Math.exp(a), b];
    },
  },
};

// ------------------------------------------------------------------ helpers for automatic initial values

/** Ends and extremes of the data: Y at the smallest and largest X (replicates averaged), X range, Y range. */
function ends(x: number[], y: number[]) {
  let xMin = Infinity;
  let xMax = -Infinity;
  for (const v of x) {
    if (v < xMin) xMin = v;
    if (v > xMax) xMax = v;
  }
  const at = (t: number) => mean(y.filter((_, i) => x[i] === t));
  return { xMin, xMax, span: xMax - xMin || 1, yFirst: at(xMin), yLast: at(xMax), yMin: Math.min(...y), yMax: Math.max(...y) };
}

/** Least-squares line through (u, v): [intercept, slope]. */
function lineFit(u: number[], v: number[]): [number, number] {
  const mu = mean(u);
  const mv = mean(v);
  let sxy = 0;
  let sxx = 0;
  u.forEach((ui, i) => ((sxy += (ui - mu) * (v[i] - mv)), (sxx += (ui - mu) ** 2)));
  const b = sxx > 0 ? sxy / sxx : 0;
  return [mv - b * mu, b];
}

/** Exact least-squares polynomial coefficients (B0…Bdeg); the fit then converges in one step. */
function polyInit(x: number[], y: number[], deg: number): number[] {
  const q = leastSquares(x.map((v) => Array.from({ length: deg + 1 }, (_, j) => v ** j)), y);
  return q.beta.map((b) => (Number.isFinite(b) ? b : 0));
}

/** Height, position and half width at half maximum of the highest point. */
function peakInit(x: number[], y: number[]) {
  const ord = x.map((_, i) => i).sort((a, b) => x[a] - x[b]);
  const xs = ord.map((i) => x[i]);
  const ys = ord.map((i) => y[i]);
  let k = 0;
  ys.forEach((v, i) => v > ys[k] && (k = i));
  const half = ys[k] / 2;
  let lo = k;
  while (lo > 0 && ys[lo] > half) lo--;
  let hi = k;
  while (hi < xs.length - 1 && ys[hi] > half) hi++;
  const span = xs[xs.length - 1] - xs[0] || 1;
  const hw = (xs[hi] - xs[lo]) / 2;
  return { height: ys[k], center: xs[k], halfWidth: hw > 0 ? hw : span / 6 };
}

/** Best wavelength on a log grid by linear least squares on [1, sin, cos], then amplitude and phase. */
function sineInit(x: number[], y: number[]): number[] {
  const xs = [...new Set(x)].sort((a, b) => a - b);
  const span = xs[xs.length - 1] - xs[0] || 1;
  let minGap = span;
  for (let i = 1; i < xs.length; i++) minGap = Math.min(minGap, xs[i] - xs[i - 1]);
  const wLo = 2 * minGap;
  const wHi = 2 * span;
  let best = { rss: Infinity, p: [mean(y), 0, span, 0] };
  for (let g = 0; g <= 400; g++) {
    const w = wLo * Math.pow(wHi / wLo, g / 400);
    const D = x.map((v) => [1, Math.sin((2 * Math.PI * v) / w), Math.cos((2 * Math.PI * v) / w)]);
    const q = leastSquares(D, y);
    if (q.rank === 3 && q.rss < best.rss) {
      const [b0, a, c] = q.beta;
      best = { rss: q.rss, p: [b0, Math.hypot(a, c), w, Math.atan2(c, a)] };
    }
  }
  return best.p;
}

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

// ------------------------------------------------------------------ fitting

/** How each point is weighted in the sum of squares. "1/Y^2", "1/Y" use the observed Y; "poisson" uses the fitted curve (1/Ŷ, iteratively). */
export type Weighting = "none" | "1/Y^2" | "1/Y" | "1/X^2" | "1/SD^2" | "poisson";

/** Any curve that can be fit: a built-in model (MODELS) or a user equation (compileEquation). */
export interface CurveModel {
  id?: string;
  name: string;
  equation: string;
  params: string[];
  f: (x: number, p: number[]) => number;
  grad: (x: number, p: number[]) => number[];
  init: (x: number[], y: number[], fixed?: Array<number | undefined>) => number[];
  inverse?: (y: number, p: number[]) => number;
  derived?: (p: number[], ci: Array<[number, number]>) => Array<{ name: string; value: number; ci?: [number, number] }>;
}

export interface FitParam {
  name: string;
  value: number;
  se: number;
  /** Asymptotic (Wald) CI: value ± t·SE. */
  ci: [number, number];
  /** Profile-likelihood CI (when `profile: true`); ±Infinity when the profile never crosses the threshold. */
  profileCI?: [number, number];
  fixed: boolean;
  /** The value ended on one of its bounds. */
  atBound: boolean;
  /** 1 − 1/(C_ii·(C⁻¹)_ii): how much this parameter depends on the others (0 = none, 1 = redundant). NaN when fixed. */
  dependency: number;
}

export interface FitResult {
  model: string;
  converged: boolean;
  iterations: number;
  params: FitParam[];
  derived: Array<{ name: string; value: number; ci?: [number, number]; profileCI?: [number, number] }>;
  /** R² (weighted when a weighting is used). */
  r2: number;
  /** (Weighted) residual sum of squares. */
  ssRes: number;
  syx: number;
  df: number;
  n: number;
  covariance: Matrix;
  tcrit: number;
  values: number[];
  predict: (x: number) => number;
  /** Confidence band of the fitted curve at X. */
  band: (x: number) => [number, number];
  /** Prediction band (where a new point is expected), using the weighting's variance at X. */
  predictionBand: (x: number) => [number, number];
  inverse?: (y: number) => number;
  /** Dependency of each parameter (NaN for fixed ones). */
  dependency: number[];
  /** True when a parameter is (nearly) redundant (dependency > 0.9999) or the covariance matrix is singular. */
  ambiguous: boolean;
  weighting: Weighting;
  robust: boolean;
  /** Indices (into the input arrays) of points removed as outliers by ROUT. */
  outliers: number[];
  /** The points used for the final fit, their residuals (Y − Ŷ) and weights. */
  x: number[];
  y: number[];
  residuals: number[];
  weights: number[];
  message?: string;
}

export interface FitOptions {
  /** Parameter constraints: fixed values by parameter name. */
  fixed?: Record<string, number>;
  /** Initial values: an array in parameter order, or by name (others come from the automatic rule). */
  initial?: number[] | Record<string, number>;
  /** Lower/upper limits by parameter name (use ±Infinity for one-sided limits). */
  bounds?: Record<string, [number, number]>;
  weighting?: Weighting;
  /** SDs of each point, for weighting "1/SD^2" (mean ± SD data). */
  sd?: ReadonlyArray<number>;
  /** Robust fit: minimise Σ ln(1 + (r/RSDR)²) (Lorentzian loss) instead of Σ r². Gives best-fit values only (SE and CI are NaN). */
  robust?: boolean;
  /** Remove outliers by ROUT at this Q (%), e.g. 1, then refit the remaining points by least squares. */
  outlierQ?: number;
  /** Also compute profile-likelihood CIs of the parameters and derived values. */
  profile?: boolean;
  maxIter?: number;
  confidence?: number;
}

interface CoreFit {
  p: number[];
  ss: number;
  iter: number;
  converged: boolean;
}

/** Levenberg–Marquardt with fixed weights, free-parameter subset and box bounds (steps are projected onto the box). */
function lmCore(model: CurveModel, X: number[], Y: number[], W: number[], p0: number[], free: number[], lo: number[], hi: number[], maxIter: number): CoreFit {
  const n = X.length;
  const k = free.length;
  const clamp = (pp: number[]) => {
    for (const i of free) pp[i] = Math.min(hi[i], Math.max(lo[i], pp[i]));
    return pp;
  };
  let p = clamp([...p0]);
  const ssr = (pp: number[]) => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const r = Y[i] - model.f(X[i], pp);
      s += W[i] * r * r;
    }
    return s;
  };
  let cur = ssr(p);
  if (k === 0) return { p, ss: cur, iter: 0, converged: Number.isFinite(cur) };
  let lambda = 1e-3;
  let converged = false;
  let iter = 0;
  let stall = 0;
  for (iter = 0; iter < maxIter; iter++) {
    const JtJ: Matrix = Array.from({ length: k }, () => new Array(k).fill(0));
    const Jtr = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const g = model.grad(X[i], p);
      const r = Y[i] - model.f(X[i], p);
      for (let a = 0; a < k; a++) {
        const ga = g[free[a]] * W[i];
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
      clamp(trial);
      const s = ssr(trial);
      if (Number.isFinite(s) && s <= cur) {
        const relChange = (cur - s) / Math.max(cur, 1e-300);
        const stepSmall = free.every((idx) => Math.abs(trial[idx] - p[idx]) <= 1e-12 * (Math.abs(p[idx]) + 1e-12));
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
  return { p, ss: cur, iter, converged };
}

/** Robust SD of the residuals: the 68.27th percentile of |r|, corrected for the number of fitted parameters. */
function rsdr(res: number[], k: number): number {
  const n = res.length;
  return (percentile(res.map(Math.abs), 0.6827) * n) / Math.max(1, n - k);
}

function baseWeights(scheme: Weighting, X: number[], Y: number[], sd: number[] | null): number[] {
  return X.map((x, i) => {
    switch (scheme) {
      case "1/Y^2":
        return 1 / (Y[i] * Y[i]);
      case "1/Y":
        return 1 / Math.abs(Y[i]);
      case "1/X^2":
        return 1 / (x * x);
      case "1/SD^2":
        return sd ? 1 / (sd[i] * sd[i]) : 1;
      default:
        return 1;
    }
  });
}

/** Fit a built-in model by (weighted) least squares, optionally robust, with ROUT outlier removal and profile CIs. */
export function fitCurve(modelId: ModelId, xIn: ReadonlyArray<number>, yIn: ReadonlyArray<number>, opts: FitOptions = {}): FitResult {
  return fitModel(MODELS[modelId], xIn, yIn, opts);
}

/** Fit any curve model (built-in or a compiled user equation). See FitOptions. */
export function fitModel(model: CurveModel, xIn: ReadonlyArray<number>, yIn: ReadonlyArray<number>, opts: FitOptions = {}): FitResult {
  const scheme: Weighting = opts.weighting ?? "none";
  const sdIn = opts.sd ? [...opts.sd] : null;
  if (scheme === "1/SD^2" && !sdIn) throw new Error("Weighting by 1/SD² needs the SD of each point.");
  // points used, with their original indices
  let idx: number[] = [];
  for (let i = 0; i < Math.min(xIn.length, yIn.length); i++) {
    if (!Number.isFinite(xIn[i]) || !Number.isFinite(yIn[i])) continue;
    if (scheme === "1/SD^2" && !(sdIn![i] > 0)) continue;
    idx.push(i);
  }
  const np = model.params.length;
  const fixedIdx = new Set<number>();
  const fixedVals: Array<number | undefined> = model.params.map((name) => opts.fixed?.[name]);
  fixedVals.forEach((v, i) => v != null && fixedIdx.add(i));
  const free = model.params.map((_, i) => i).filter((i) => !fixedIdx.has(i));
  const k = free.length;
  const lo = model.params.map((name) => opts.bounds?.[name]?.[0] ?? -Infinity);
  const hi = model.params.map((name) => opts.bounds?.[name]?.[1] ?? Infinity);
  const maxIter = opts.maxIter ?? 1000;
  const conf = opts.confidence ?? 0.95;

  const pick = (ix: number[]) => ({ X: ix.map((i) => xIn[i]), Y: ix.map((i) => yIn[i]), SD: sdIn ? ix.map((i) => sdIn[i]) : null });
  let { X, Y, SD } = pick(idx);
  if (scheme !== "none" && scheme !== "poisson") {
    const w0 = baseWeights(scheme, X, Y, SD);
    const bad = w0.some((w) => !Number.isFinite(w));
    if (bad) throw new Error(`Weighting by ${scheme} needs non-zero ${scheme === "1/X^2" ? "X" : "Y"} values.`);
  }

  const start = (): number[] => {
    const auto = model.init(X, Y, fixedVals);
    let p0: number[];
    if (Array.isArray(opts.initial)) p0 = model.params.map((_, i) => (Number.isFinite((opts.initial as number[])[i]) ? (opts.initial as number[])[i] : auto[i]));
    else {
      const rec = opts.initial as Record<string, number> | undefined;
      p0 = model.params.map((name, i) => (rec && Number.isFinite(rec[name]) ? rec[name] : auto[i]));
    }
    fixedVals.forEach((v, i) => v != null && (p0[i] = v));
    return p0;
  };

  /** Least squares with the chosen weighting (iterating the weights when they depend on the fit). */
  const lsFit = (Xs: number[], Ys: number[], SDs: number[] | null, p0: number[]) => {
    let W = baseWeights(scheme, Xs, Ys, SDs);
    let fit = lmCore(model, Xs, Ys, W, p0, free, lo, hi, maxIter);
    let iters = fit.iter;
    if (scheme === "poisson") {
      for (let outer = 0; outer < 200; outer++) {
        W = Xs.map((x) => 1 / Math.max(Math.abs(model.f(x, fit.p)), 1e-12));
        const next = lmCore(model, Xs, Ys, W, fit.p, free, lo, hi, maxIter);
        iters += next.iter;
        const change = free.reduce((m, i) => Math.max(m, Math.abs(next.p[i] - fit.p[i]) / (Math.abs(fit.p[i]) + 1e-10)), 0);
        fit = next;
        if (change < 1e-11) break;
      }
      W = Xs.map((x) => 1 / Math.max(Math.abs(model.f(x, fit.p)), 1e-12));
      fit = { ...fit, ss: Xs.reduce((s, x, i) => s + W[i] * (Ys[i] - model.f(x, fit.p)) ** 2, 0) };
    }
    return { ...fit, iter: iters, W };
  };

  /** Robust (Lorentzian) fit by iteratively reweighted least squares. */
  const robustFit = (Xs: number[], Ys: number[], SDs: number[] | null, p0: number[]) => {
    let fit = lsFit(Xs, Ys, SDs, p0);
    const w0 = fit.W;
    let p = fit.p;
    let iters = fit.iter;
    let W = w0;
    for (let outer = 0; outer < 100; outer++) {
      const r = Xs.map((x, i) => Math.sqrt(w0[i]) * (Ys[i] - model.f(x, p)));
      const s = rsdr(r, k);
      if (!(s > 0)) break;
      W = w0.map((w, i) => w / (1 + (r[i] / s) ** 2));
      const next = lmCore(model, Xs, Ys, W, p, free, lo, hi, maxIter);
      iters += next.iter;
      const change = free.reduce((m, i) => Math.max(m, Math.abs(next.p[i] - p[i]) / (Math.abs(p[i]) + 1e-10)), 0);
      p = next.p;
      fit = { ...next, W };
      if (change < 1e-10) break;
    }
    return { ...fit, p, iter: iters, w0 };
  };

  let p0 = start();
  const outliers: number[] = [];
  let core: CoreFit & { W: number[] };
  const robustOnly = !!opts.robust && opts.outlierQ == null;
  if (opts.outlierQ != null) {
    // ROUT (Motulsky & Brown 2006): robust fit, then a false discovery rate test of the residuals
    const rf = robustFit(X, Y, SD, p0);
    const r = X.map((x, i) => Math.sqrt(rf.w0[i]) * (Y[i] - model.f(x, rf.p)));
    const n0 = X.length;
    const s = rsdr(r, k);
    if (s > 0 && n0 - k > 0) {
      const order = r.map((_, i) => i).sort((a, b) => Math.abs(r[b]) - Math.abs(r[a]));
      const q = opts.outlierQ / 100;
      for (let j = 0; j < order.length; j++) {
        const i = order[j];
        const pval = tTwoTailed(Math.abs(r[i]) / s, n0 - k);
        if (pval < (q * (n0 - j)) / n0) outliers.push(idx[i]);
        else break;
      }
    }
    if (outliers.length) {
      idx = idx.filter((i) => !outliers.includes(i));
      ({ X, Y, SD } = pick(idx));
    }
    p0 = rf.p;
    core = lsFit(X, Y, SD, p0);
  } else if (robustOnly) core = robustFit(X, Y, SD, p0);
  else core = lsFit(X, Y, SD, p0);
  outliers.sort((a, b) => a - b);

  const p = core.p;
  const W = core.W;
  const n = X.length;
  const cur = core.ss;
  // Covariance from the final (weighted) Jacobian
  const JtJ: Matrix = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let i = 0; i < n; i++) {
    const g = model.grad(X[i], p);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) JtJ[a][b] += W[i] * g[free[a]] * g[free[b]];
  }
  const inv = invert(JtJ);
  const df = n - k;
  const s2 = cur / df;
  const tcrit = tInv(1 - (1 - conf) / 2, df);
  const cov: Matrix = Array.from({ length: np }, () => new Array(np).fill(0));
  if (inv && !robustOnly) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) cov[free[a]][free[b]] = inv[a][b] * s2;
  const dependency = model.params.map(() => NaN);
  if (inv) free.forEach((i, a) => (dependency[i] = k > 1 ? Math.min(1, Math.max(0, 1 - 1 / (JtJ[a][a] * inv[a][a]))) : 0));
  else free.forEach((i) => (dependency[i] = 1));
  const ambiguous = !inv || dependency.some((d) => d > 0.9999);
  const params: FitParam[] = model.params.map((name, i) => {
    const isFixed = fixedIdx.has(i);
    const se = isFixed ? 0 : robustOnly || !inv ? NaN : Math.sqrt(cov[i][i]);
    const atBound = !isFixed && (p[i] === lo[i] || p[i] === hi[i]);
    return { name, value: p[i], se, ci: [p[i] - tcrit * se, p[i] + tcrit * se] as [number, number], fixed: isFixed, atBound, dependency: dependency[i] };
  });

  // profile-likelihood CIs: where the SS, refit with the parameter held, rises by s²·t²
  if (opts.profile && !robustOnly && df > 0 && cur > 0) {
    const target = cur + s2 * tcrit * tcrit;
    for (const j of free) {
      const others = free.filter((i) => i !== j);
      const ssAt = (v: number, warm: number[]) => {
        const pp = [...warm];
        pp[j] = v;
        const f = lmCore(model, X, Y, W, pp, others, lo, hi, maxIter);
        return { ss: Number.isFinite(f.ss) ? f.ss : Infinity, p: f.p };
      };
      const bound = (dir: number): number => {
        const se = params[j].se;
        let step = Number.isFinite(se) && se > 0 ? 0.5 * se : Math.max(0.1 * Math.abs(p[j]), 1e-3);
        let vPrev = p[j];
        let ssPrev = cur;
        let warm = p;
        for (let it = 0; it < 60; it++) {
          let v = vPrev + dir * step;
          const limit = dir < 0 ? lo[j] : hi[j];
          if ((dir < 0 && v <= limit) || (dir > 0 && v >= limit)) v = limit;
          const r = ssAt(v, warm);
          if (r.ss >= target) {
            // bracket [vPrev, v]: Illinois (regula falsi), bisection when the SS is not finite
            let a = vPrev;
            let fa = ssPrev - target;
            let b = v;
            let fb = r.ss - target;
            let wa = warm;
            let side = 0;
            for (let q = 0; q < 100 && Math.abs(b - a) > 1e-10 * (Math.abs(a) + Math.abs(step)); q++) {
              const c = Number.isFinite(fb) ? (a * fb - b * fa) / (fb - fa) : (a + b) / 2;
              const rc = ssAt(c, wa);
              const fc = rc.ss - target;
              if (fc < 0) {
                a = c;
                fa = fc;
                wa = rc.p;
                if (side === -1) fb /= 2;
                side = -1;
              } else {
                b = c;
                fb = fc;
                if (side === 1) fa /= 2;
                side = 1;
              }
              if (Math.abs(fc) < 1e-12 * target) return c;
            }
            return (a + b) / 2;
          }
          if (v === limit) return limit;
          vPrev = v;
          ssPrev = r.ss;
          warm = r.p;
          step *= 1.6;
        }
        return dir * Infinity;
      };
      params[j].profileCI = [bound(-1), bound(1)];
    }
    fixedIdx.forEach((i) => (params[i].profileCI = [p[i], p[i]]));
  }

  const my = Y.reduce((s, v, i) => s + W[i] * v, 0) / W.reduce((s, w) => s + w, 0);
  let sst = 0;
  Y.forEach((v, i) => (sst += W[i] * (v - my) ** 2));
  const predict = (x: number) => model.f(x, p);
  const meanVar = SD ? SD.reduce((s, v) => s + v * v, 0) / SD.length : 1;
  /** Variance of a new point at x relative to s² (1/weight at x). */
  const varFactor = (x: number) => {
    const yh = predict(x);
    switch (scheme) {
      case "1/Y^2":
        return yh * yh;
      case "1/Y":
      case "poisson":
        return Math.abs(yh);
      case "1/X^2":
        return x * x;
      case "1/SD^2":
        return meanVar;
      default:
        return 1;
    }
  };
  const bandHalf = (x: number, extra: number) => {
    const g = model.grad(x, p);
    let v = 0;
    for (let a = 0; a < np; a++) for (let b = 0; b < np; b++) v += g[a] * cov[a][b] * g[b];
    return tcrit * Math.sqrt(Math.max(0, v + extra));
  };
  const fitted = [...p];
  const derivedOf = (ci: Array<[number, number]>) => (model.derived ? model.derived(p, ci) : []);
  const derived: FitResult["derived"] = derivedOf(params.map((q) => q.ci));
  if (params.every((q) => q.profileCI)) {
    const dp = derivedOf(params.map((q) => q.profileCI!));
    derived.forEach((d, i) => dp[i]?.ci && (d.profileCI = dp[i].ci));
  }
  const residuals = X.map((x, i) => Y[i] - model.f(x, p));
  return {
    model: model.id ?? "custom",
    converged: core.converged && !!inv,
    iterations: core.iter,
    params,
    derived,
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
      const h = robustOnly ? NaN : bandHalf(x, 0);
      const y = predict(x);
      return [y - h, y + h];
    },
    predictionBand: (x) => {
      const h = robustOnly ? NaN : bandHalf(x, s2 * varFactor(x));
      const y = predict(x);
      return [y - h, y + h];
    },
    inverse: model.inverse ? (y: number) => model.inverse!(y, fitted) : undefined,
    dependency,
    ambiguous,
    weighting: scheme,
    robust: robustOnly,
    outliers,
    x: X,
    y: Y,
    residuals,
    weights: W,
    message: !inv ? "Ambiguous fit: covariance matrix is singular" : ambiguous ? "Ambiguous fit: a parameter is almost fully determined by the others" : undefined,
  };
}

/** Cheng-Prusoff: Ki from an IC50 measured with radioligand concentration L of dissociation constant Kd (same units). */
export function chengPrusoff(ic50: number, radioligand: number, kd: number): number {
  return ic50 / (1 + radioligand / kd);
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
export function fitGlobal(modelId: ModelId | CurveModel, sets: Array<{ x: number[]; y: number[] }>, shared: string[], conf = 0.95): GlobalFit {
  const model = typeof modelId === "string" ? MODELS[modelId] : modelId;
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
  const sep = sets.map((s) => fitModel(model, s.x, s.y));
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

/**
 * Parameter names before file version 4, by model. Older project files store
 * constraints, initial values, shared and compared parameters under these names.
 */
const OLD_PARAM_NAMES: Partial<Record<ModelId, Record<string, string>>> = {
  log_agonist_4pl: { HillSlope: "nH" },
  log_inhibitor_4pl: { HillSlope: "nH" },
  log_agonist_norm: { HillSlope: "nH" },
  log_inhibitor_norm: { HillSlope: "nH" },
  asymmetric_5pl: { HillSlope: "nH" },
  straight_line: { YIntercept: "Intercept" },
  competitive_ki: { RadioligandNM: "LigandConc", HotKdNM: "LigandKd" },
};

/** Rename old parameter names in a curve fit's saved options (custom equations keep their own names). */
export function migrateCurveParamNames(o: {
  model?: ModelId;
  useEquation?: boolean;
  compareParam?: string;
  shared?: string[];
  constraints?: Record<string, unknown>;
  initialValues?: Record<string, number>;
}): void {
  if (o.useEquation) return;
  const map = OLD_PARAM_NAMES[o.model ?? "log_agonist_4pl"];
  if (!map) return;
  const rename = (k: string) => map[k] ?? k;
  if (typeof o.compareParam === "string") o.compareParam = rename(o.compareParam);
  if (Array.isArray(o.shared)) o.shared = o.shared.map((k) => (typeof k === "string" ? rename(k) : k));
  for (const key of ["constraints", "initialValues"] as const) {
    const rec = o[key] as Record<string, unknown> | undefined;
    if (!rec || typeof rec !== "object") continue;
    for (const [oldName, newName] of Object.entries(map)) {
      if (oldName in rec && !(newName in rec)) {
        rec[newName] = rec[oldName];
        delete rec[oldName];
      }
    }
  }
}
