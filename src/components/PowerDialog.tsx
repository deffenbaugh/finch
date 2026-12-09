/**
 * Power and sample size: a standalone tool (no data table needed). Choose the design, enter what is known and
 * solve for the power, the sample size or the smallest detectable effect. The logic is in lib/tools.ts.
 */
import React from "react";
import { Field, Modal, NumberInput, Select } from "./common";
import type { ExperimentPlan } from "../lib/plan";
import { DEFAULT_EFFECT, DEFAULT_POWER_SPEC, POWER_DESIGNS, nUnit, powerAt, powerCurve, solvePower, type PowerDesign, type PowerSolveFor, type PowerSpec } from "../lib/tools";

/** Observed values to 4 significant figures, so the fields read cleanly. */
function roundSpec(s: PowerSpec): PowerSpec {
  const r = (x: number) => Number(x.toPrecision(4));
  return { ...s, effect: r(s.effect), sd: r(s.sd), p1: r(s.p1), eventProbability: r(s.eventProbability) };
}

const isT = (d: PowerDesign) => d === "unpaired" || d === "paired" || d === "oneSample";

/** Label of the effect field for each design. */
function effectLabel(d: PowerDesign): string {
  switch (d) {
    case "unpaired":
      return "Difference between the means";
    case "paired":
      return "Mean of the differences";
    case "oneSample":
      return "Difference from the hypothetical value";
    case "anova":
      return "SD of the group means";
    case "proportions":
      return "Proportion in group 2 (0–1)";
    case "correlation":
      return "Correlation coefficient (r)";
    case "logrank":
      return "Hazard ratio";
  }
}

function nLabel(d: PowerDesign): string {
  const u = nUnit(d, 2);
  return `Sample size (${u})`;
}

export function PowerDialog({ onClose, plan }: { onClose: () => void; plan?: ExperimentPlan }) {
  const [spec, setSpec] = React.useState<PowerSpec>(() => (plan ? roundSpec(plan.spec) : DEFAULT_POWER_SPEC));
  const set = (patch: Partial<PowerSpec>) => setSpec((s) => ({ ...s, ...patch }));
  const setDesign = (design: PowerDesign) => set({ design, effect: DEFAULT_EFFECT[design], n: design === "logrank" ? 100 : design === "correlation" ? 30 : 12 });
  const solved = React.useMemo(() => {
    try {
      return { ok: solvePower(spec) } as const;
    } catch (e) {
      return { error: (e as Error).message } as const;
    }
  }, [spec]);
  const d = spec.design;
  const solveOptions: Array<{ value: PowerSolveFor; label: string }> = [
    { value: "n", label: d === "logrank" ? "Number of events" : "Sample size" },
    { value: "power", label: "Power" },
    { value: "effect", label: "Smallest detectable effect" },
  ];
  return (
    <Modal
      title={plan ? "Plan the next experiment" : "Power and sample size"}
      onClose={onClose}
      width={560}
      footer={
        <button className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="p-4 text-[12.5px]">
        {plan ? (
          <div className="mb-3 rounded border border-[#cfe0d2] bg-[#f3faf4] px-3 py-2 text-[12px] text-[#1f3d26]">
            <div>
              This result showed {plan.observed}. To detect an effect this large with {Math.round(spec.power * 100)}% power at α = {spec.alpha}:
            </div>
            <table className="mt-1.5">
              <tbody>
                {plan.shrink.map((r) => (
                  <tr key={r.fraction}>
                    <td className="pr-3">{r.fraction === 1 ? "The observed effect" : `${r.fraction * 100}% of it`}</td>
                    <td className="font-semibold">{r.n == null ? "—" : `${r.n} ${nUnit(plan.spec.design, r.n)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-1.5 text-[11.5px] text-[#456a4e]">
              Effects in small pilot studies are often larger than the true effect, so plan for a smaller one, or for the smallest effect that would matter to you. {plan.note}
            </div>
          </div>
        ) : (
          <p className="mb-2 text-[#546e7a]">Plan a study before collecting data: enter what you know, and Finch works out the rest.</p>
        )}
        <Field label="Design">
          <Select value={d} onChange={setDesign} options={POWER_DESIGNS.map((x) => ({ value: x.id, label: x.label }))} width={290} />
        </Field>
        <Field label="Find">
          <span className="flex gap-3" role="radiogroup" aria-label="Find">
            {solveOptions.map((o) => (
              <label key={o.value} className="flex items-center gap-1">
                <input type="radio" name="power-solve" checked={spec.solveFor === o.value} onChange={() => set({ solveFor: o.value })} />
                {o.label}
              </label>
            ))}
          </span>
        </Field>
        <div className="mt-2 rounded border border-sp-border bg-[#f8fafc] px-3 py-1">
          {spec.solveFor !== "power" && (
            <Field label="Power (%)">
              <NumberInput value={Math.round(spec.power * 1000) / 10} onChange={(v) => set({ power: v / 100 })} step={5} min={1} max={99.9} width={80} />
            </Field>
          )}
          {spec.solveFor !== "n" && (
            <Field label={nLabel(d)}>
              <NumberInput value={spec.n} onChange={(v) => set({ n: v })} min={1} width={80} />
            </Field>
          )}
          {spec.solveFor !== "effect" && (
            <Field label={effectLabel(d)}>
              <NumberInput value={spec.effect} onChange={(v) => set({ effect: v })} step={d === "proportions" || d === "correlation" ? 0.05 : 0.1} width={80} />
            </Field>
          )}
          {(isT(d) || d === "anova") && (
            <Field label={d === "paired" ? "SD of the differences" : d === "anova" ? "SD within each group" : "Standard deviation"}>
              <NumberInput value={spec.sd} onChange={(v) => set({ sd: v })} step={0.1} width={80} />
            </Field>
          )}
          {d === "anova" && (
            <Field label="Number of groups">
              <NumberInput value={spec.groups} onChange={(v) => set({ groups: Math.round(v) })} min={2} max={50} width={80} />
            </Field>
          )}
          {d === "proportions" && (
            <Field label="Proportion in group 1 (0–1)">
              <NumberInput value={spec.p1} onChange={(v) => set({ p1: v })} step={0.05} width={80} />
            </Field>
          )}
          {d === "logrank" && (
            <Field label="Chance that a subject has an event (0–1)">
              <NumberInput value={spec.eventProbability} onChange={(v) => set({ eventProbability: v })} step={0.05} width={80} />
            </Field>
          )}
          <Field label="Alpha (significance level)">
            <NumberInput value={spec.alpha} onChange={(v) => set({ alpha: v })} step={0.01} width={80} />
          </Field>
          {d !== "anova" && (
            <Field label="Test">
              <Select
                value={spec.tails}
                onChange={(v) => set({ tails: v })}
                options={[
                  { value: "two", label: "Two-sided" },
                  { value: "one", label: "One-sided" },
                ]}
                width={120}
              />
            </Field>
          )}
        </div>
        {"error" in solved ? (
          <p className="mt-3 rounded bg-[#fff4e5] px-3 py-2 text-[#8a5300]">{solved.error}</p>
        ) : (
          <>
            <p className="mt-3 rounded bg-[#eef5ff] px-3 py-2 text-[13px] leading-snug text-[#1d3557]" aria-live="polite">
              {solved.ok.sentence}
            </p>
            <PowerCurve spec={spec} effect={solved.ok.effect} n={solved.ok.nCeiling} power={spec.solveFor === "power" ? solved.ok.power : spec.power} />
            {d === "correlation" && <p className="text-[11px] text-[#7a8796]">Uses Fisher’s z approximation.</p>}
            {d === "logrank" && <p className="text-[11px] text-[#7a8796]">Uses Schoenfeld’s formula: power depends on the number of events, not on the number of subjects.</p>}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Power against sample size at the effect of the answer, with the answer marked. */
function PowerCurve({ spec, effect, n, power }: { spec: PowerSpec; effect: number; n: number; power: number }) {
  const pts = React.useMemo(() => powerCurve(spec, effect, n), [spec, effect, n]);
  if (pts.length < 2) return null;
  const W = 500;
  const H = 170;
  const m = { l: 40, r: 12, t: 10, b: 32 };
  const x0 = pts[0].n;
  const x1 = pts[pts.length - 1].n;
  const sx = (v: number) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const sy = (p: number) => H - m.b - p * (H - m.t - m.b);
  const path = pts.map((q, i) => `${i ? "L" : "M"}${sx(q.n).toFixed(1)},${sy(q.power).toFixed(1)}`).join("");
  const step = niceStep((x1 - x0) / 5);
  const xt: number[] = [];
  for (let v = Math.ceil(x0 / step) * step; v <= x1 + 1e-9; v += step) xt.push(v);
  const unit = spec.design === "logrank" ? "Events" : nUnit(spec.design, 2).replace(/^./, (c) => c.toUpperCase());
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Power against ${unit.toLowerCase()}`} className="mt-2" style={{ maxWidth: W }}>
      {[0, 0.2, 0.4, 0.6, 0.8, 1].map((p) => (
        <g key={p}>
          <line x1={m.l} x2={W - m.r} y1={sy(p)} y2={sy(p)} stroke="#e3e8ef" />
          <text x={m.l - 5} y={sy(p) + 3.5} fontSize={10} textAnchor="end" fill="#5a6878">
            {Math.round(p * 100)}%
          </text>
        </g>
      ))}
      {xt.map((v) => (
        <text key={v} x={sx(v)} y={H - m.b + 13} fontSize={10} textAnchor="middle" fill="#5a6878">
          {Number(v.toPrecision(6))}
        </text>
      ))}
      <line x1={m.l} x2={W - m.r} y1={H - m.b} y2={H - m.b} stroke="#8a97a6" />
      <line x1={m.l} x2={m.l} y1={m.t} y2={H - m.b} stroke="#8a97a6" />
      <line x1={m.l} x2={W - m.r} y1={sy(power)} y2={sy(power)} stroke="#c47a00" strokeDasharray="4 3" />
      <path d={path} fill="none" stroke="#2f6fb5" strokeWidth={2} />
      {n >= x0 && n <= x1 && <circle cx={sx(n)} cy={sy(Math.min(1, Math.max(0, powerAt(spec, n, effect))))} r={4} fill="#2f6fb5" stroke="#fff" strokeWidth={1.5} />}
      <text x={(m.l + W - m.r) / 2} y={H - 4} fontSize={10.5} textAnchor="middle" fill="#3b4a5c">
        {unit}
      </text>
    </svg>
  );
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / e;
  const s = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return Math.max(1, s * e);
}
