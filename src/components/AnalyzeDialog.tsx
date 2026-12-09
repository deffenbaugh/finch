import React from "react";
import { openTool } from "./ToolsHost";
import { useStore, findTable, findAnalysis } from "../store/project";
import type { AnalysisOptions, AnalysisType } from "../types";
import { ANALYSES, CATEGORY_ORDER, analysisInfo } from "../lib/analyses";
import { MODELS, type ModelId } from "../stats/nonlinear";
import { Check, Field, Modal, Select, TextInput } from "./common";
import { defaultAnalysisName, saveAnalysis } from "../lib/actions";
import { letter } from "../lib/factory";
import { ContingencyOptions, RocOptions, SurvivalOptions } from "../lib/analyses/categorical";
import { LinregOptions, MultivarModelOptions, NonlinFitOptions, nonlinModel } from "../lib/analyses/models";

export function AnalyzeDialog({ tableId, preset, editId }: { tableId: string; preset?: AnalysisType; editId?: string }) {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const t = findTable(project, tableId);
  const existing = findAnalysis(project, editId);
  const available = ANALYSES.filter((a) => t && a.kinds.includes(t.kind));
  const [type, setType] = React.useState<AnalysisType>(existing?.type ?? preset ?? available[0]?.type ?? "descriptive");
  const [opts, setOpts] = React.useState<AnalysisOptions>(() => existing?.options ?? (t ? analysisInfo(type).defaults(t) : {}));
  const [name, setName] = React.useState(existing?.name ?? "");
  const [query, setQuery] = React.useState("");
  // Every hook must run before this early return (the table can vanish on undo).
  if (!t) return null;

  const pick = (ty: AnalysisType) => {
    setType(ty);
    // Keep the confidence level and significance threshold when switching analyses.
    setOpts((o) => ({ ...analysisInfo(ty).defaults(t), ...(o.confidenceLevel != null ? { confidenceLevel: o.confidenceLevel } : {}), ...(o.alpha != null ? { alpha: o.alpha } : {}) }));
  };
  const set = (patch: Partial<AnalysisOptions>) => setOpts((o) => ({ ...o, ...patch }));
  const dsOptions = t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));
  const toggleDs = (i: number, on: boolean) => {
    const cur = new Set(opts.datasets ?? t.datasets.map((_, k) => k));
    on ? cur.add(i) : cur.delete(i);
    set({ datasets: [...cur].sort((a, b) => a - b) });
  };
  const shown = available.filter((a) => !query.trim() || (a.label + " " + a.description).toLowerCase().includes(query.trim().toLowerCase()));
  const categories = Array.from(new Set(shown.map((a) => a.category))).sort((x, y) => CATEGORY_ORDER.indexOf(x) - CATEGORY_ORDER.indexOf(y));
  const tails = (
    <Field label="P value">
      <Select
        value={opts.tails ?? "two"}
        onChange={(v) => set({ tails: v })}
        options={[
          { value: "two", label: "Two-tailed" },
          { value: "greater", label: "One-tailed (B > A)" },
          { value: "less", label: "One-tailed (B < A)" },
        ]}
      />
    </Field>
  );
  const twoColumns = (
    <>
      <Field label="Column A">
        <Select value={opts.a ?? 0} onChange={(v) => set({ a: v })} options={dsOptions} width={200} />
      </Field>
      <Field label="Column B">
        <Select value={opts.b ?? 1} onChange={(v) => set({ b: v })} options={dsOptions} width={200} />
      </Field>
    </>
  );
  const datasetChecks = (
    <div className="mt-2">
      <div className="mb-1 text-[12px] font-semibold text-[#23405f]">Data sets to analyze</div>
      <div className="max-h-32 overflow-auto rounded border border-sp-border p-2">
        {t.datasets.map((d, i) => (
          <Check key={d.id} label={`${letter(i)}: ${d.title}`} checked={(opts.datasets ?? t.datasets.map((_, k) => k)).includes(i)} onChange={(v) => toggleDs(i, v)} />
        ))}
      </div>
    </div>
  );

  const xChecks = (label: string, exclude: number[]) => (
    <div className="mt-2">
      <div className="mb-1 text-[12px] font-semibold text-[#23405f]">{label}</div>
      <div className="max-h-40 overflow-auto rounded border border-sp-border p-2">
        {t.datasets.map((d, i) =>
          exclude.includes(i) ? null : (
            <Check
              key={d.id}
              label={`${letter(i)}: ${d.title}`}
              checked={(opts.xVars ?? []).includes(i)}
              onChange={(v) => {
                const cur = new Set(opts.xVars ?? []);
                v ? cur.add(i) : cur.delete(i);
                set({ xVars: [...cur].sort((a, b) => a - b) });
              }}
            />
          ),
        )}
      </div>
    </div>
  );
  const params = (() => {
    switch (type) {
      case "multreg":
      case "logistic":
        return (
          <>
            <Field label={type === "logistic" ? "Y: outcome variable (0 / 1)" : "Y: dependent variable"}>
              <Select value={opts.yVar ?? 0} onChange={(v) => set({ yVar: v, xVars: (opts.xVars ?? []).filter((x) => x !== v) })} options={dsOptions} width={220} />
            </Field>
            {xChecks("X: independent variables (predictors)", [opts.yVar ?? 0])}
            <div className="mt-2 text-[11.5px] text-[#607d8b]">
              Each row is one observation; rows missing any chosen value are skipped. Code categories as numbers (e.g. sex: 0 = female, 1 = male).
              {type === "logistic" && " The Y column must contain only 0 and 1."}
            </div>
            <MultivarModelOptions type={type} t={t} opts={opts} set={set} />
          </>
        );
      case "corrmatrix":
        return (
          <>
            <Field label="Correlation coefficient">
              <Select
                value={opts.method ?? "pearson"}
                onChange={(v) => set({ method: v })}
                options={[
                  { value: "pearson", label: "Pearson (assume Gaussian)" },
                  { value: "spearman", label: "Spearman (nonparametric)" },
                  { value: "kendall", label: "Kendall's tau (nonparametric, robust to ties)" },
                ]}
              />
            </Field>
            {datasetChecks}
          </>
        );
      case "ttest":
        return (
          <>
            {twoColumns}
            <Field label="Experimental design">
              <Select
                value={opts.paired ? "paired" : "unpaired"}
                onChange={(v) => set({ paired: v === "paired" })}
                options={[
                  { value: "unpaired", label: "Unpaired" },
                  { value: "paired", label: "Paired" },
                ]}
              />
            </Field>
            {!opts.paired && <Check label="Welch's correction (do not assume equal SDs)" checked={!!opts.welch} onChange={(v) => set({ welch: v })} />}
            <Field label="Difference to test against (B - A)">
              <NumInput value={opts.nullDiff ?? 0} onChange={(v) => set({ nullDiff: v ?? 0 })} />
            </Field>
            {opts.paired && (t.entryMode === "meanSdN" || t.entryMode === "meanSemN") && (
              <div className="mt-1 rounded border border-sp-border p-2">
                <div className="mb-1 text-[11.5px] text-[#607d8b]">This table holds summary data, so enter the differences (B - A) directly:</div>
                <Field label="Mean of the differences (B - A)">
                  <NumInput value={opts.diffMean ?? null} onChange={(v) => set({ diffMean: v ?? undefined })} />
                </Field>
                <Field label="SD of the differences">
                  <NumInput value={opts.diffSd ?? null} onChange={(v) => set({ diffSd: v ?? undefined })} />
                </Field>
                <Field label="Number of pairs">
                  <NumInput value={opts.diffN ?? null} onChange={(v) => set({ diffN: v ?? undefined })} />
                </Field>
              </div>
            )}
            {tails}
          </>
        );
      case "mannwhitney":
      case "wilcoxon":
        return (
          <>
            {twoColumns}
            {tails}
          </>
        );
      case "oneway":
      case "rmanova":
        return (
          <>
            {datasetChecks}
            <Field label="Multiple comparisons">
              <Select
                value={opts.postHoc ?? "tukey"}
                onChange={(v) => set({ postHoc: v })}
                width={260}
                options={[
                  { value: "tukey", label: "Tukey (compare every mean with every other)" },
                  { value: "dunnett", label: "Dunnett (compare each mean with a control)" },
                  { value: "sidak", label: "Šídák (all pairs)" },
                  { value: "bonferroni", label: "Bonferroni (all pairs)" },
                  { value: "holm", label: "Holm-Šídák (all pairs, more power)" },
                  ...(type === "oneway"
                    ? [
                        { value: "gameshowell" as const, label: "Games-Howell (unequal SDs)" },
                        { value: "dunnettt3" as const, label: "Dunnett's T3 (unequal SDs, small samples)" },
                        { value: "scheffe" as const, label: "Scheffé (all pairs, most conservative)" },
                      ]
                    : []),
                  { value: "fisher", label: "Fisher's LSD (no correction)" },
                  { value: "none", label: "No multiple comparisons" },
                ]}
              />
            </Field>
            {opts.postHoc === "dunnett" && (
              <Field label="Control column">
                <Select value={opts.control ?? 0} onChange={(v) => set({ control: v })} options={dsOptions} width={200} />
              </Field>
            )}
            {type === "oneway" && <Check label="Test for linear trend across the columns (left to right)" checked={!!opts.trend} onChange={(v) => set({ trend: v })} />}
            {type === "rmanova" && (
              <Field label="Sphericity correction">
                <Select
                  value={opts.sphericity ?? "none"}
                  onChange={(v) => set({ sphericity: v })}
                  width={260}
                  options={[
                    { value: "none", label: "None (assume sphericity)" },
                    { value: "gg", label: "Geisser-Greenhouse" },
                    { value: "hf", label: "Huynh-Feldt" },
                    { value: "auto", label: "Automatic (Geisser-Greenhouse if Mauchly's test is significant)" },
                  ]}
                />
              </Field>
            )}
          </>
        );
      case "nested":
        return (
          <>
            {datasetChecks}
            <Field label="Multiple comparisons (3+ groups)">
              <Select
                value={opts.postHoc ?? "tukey"}
                onChange={(v) => set({ postHoc: v })}
                width={260}
                options={[
                  { value: "tukey", label: "Tukey (every mean with every other)" },
                  { value: "sidak", label: "Šídák" },
                  { value: "holm", label: "Holm-Šídák" },
                  { value: "bonferroni", label: "Bonferroni" },
                  { value: "fisher", label: "Fisher's LSD (no correction)" },
                  { value: "none", label: "None" },
                ]}
              />
            </Field>
            <div className="mt-2 text-[11.5px] text-[#607d8b]">Each subcolumn is one subject (e.g. a mouse); rows are technical replicates. The subject is treated as a random factor, so the test is not inflated by pseudoreplication.</div>
          </>
        );
      case "cox":
        if (t.kind === "multivar")
          return (
            <>
              <Field label="Time (follow-up) variable">
                <Select value={opts.yVar ?? 0} onChange={(v) => set({ yVar: v, xVars: (opts.xVars ?? []).filter((x) => x !== v) })} options={dsOptions} width={220} />
              </Field>
              <Field label="Event variable (1 = event, 0 = censored)">
                <Select value={opts.eventVar ?? 1} onChange={(v) => set({ eventVar: v, xVars: (opts.xVars ?? []).filter((x) => x !== v) })} options={dsOptions} width={220} />
              </Field>
              {xChecks("Covariates", [opts.yVar ?? 0, opts.eventVar ?? 1])}
            </>
          );
        return (
          <Field label="Reference group (hazard ratio = 1)">
            <Select value={opts.control ?? 0} onChange={(v) => set({ control: v })} options={dsOptions} width={220} />
          </Field>
        );
      case "roc":
        return <RocOptions t={t} opts={opts} set={set} />;
      case "survival":
        return <SurvivalOptions t={t} opts={opts} set={set} />;
      case "normality":
        return (
          <>
            {datasetChecks}
            <Check label="Also test for a lognormal distribution (log of values)" checked={!!opts.lognormal} onChange={(v) => set({ lognormal: v })} />
          </>
        );
      case "onesample":
        return (
          <>
            {datasetChecks}
            <Field label="Hypothetical value">
              <NumInput value={opts.hypothetical ?? 0} onChange={(v) => set({ hypothetical: v ?? 0 })} />
            </Field>
            <Field label="P value">
              <Select
                value={opts.tails ?? "two"}
                onChange={(v) => set({ tails: v })}
                options={[
                  { value: "two", label: "Two-tailed" },
                  { value: "greater", label: "One-tailed (mean > hypothetical)" },
                  { value: "less", label: "One-tailed (mean < hypothetical)" },
                ]}
              />
            </Field>
          </>
        );
      case "outliers":
        return (
          <>
            {datasetChecks}
            <Field label="Method">
              <Select
                value={opts.outlierMethod ?? "rout"}
                onChange={(v) => set({ outlierMethod: v, outlierQ: v === "rout" ? 1 : 5 })}
                width={260}
                options={[
                  { value: "rout", label: "ROUT (any number of outliers)" },
                  { value: "grubbs", label: "Grubbs (iterative, Gaussian data)" },
                ]}
              />
            </Field>
            <Field label={(opts.outlierMethod ?? "rout") === "rout" ? "Q (max. false discovery rate, %)" : "Alpha (%)"}>
              <Select
                value={opts.outlierQ ?? 1}
                onChange={(v) => set({ outlierQ: v })}
                options={[0.1, 0.5, 1, 2, 5, 10].map((v) => ({ value: v, label: `${v}%` }))}
              />
            </Field>
          </>
        );
      case "freqdist":
        return (
          <>
            {datasetChecks}
            <Field label="Bin width (blank = automatic)">
              <NumInput value={opts.binWidth ?? null} onChange={(v) => set({ binWidth: v && v > 0 ? v : null })} />
            </Field>
            <Field label="Tabulate">
              <Select
                value={opts.relative ?? "count"}
                onChange={(v) => set({ relative: v })}
                options={[
                  { value: "count", label: "Number of values" },
                  { value: "percent", label: "Relative frequency (%)" },
                  { value: "fraction", label: "Relative frequency (fraction)" },
                ]}
              />
            </Field>
            <Check label="Cumulative" checked={!!opts.cumulative} onChange={(v) => set({ cumulative: v })} />
          </>
        );
      case "multiplet":
        return (
          <>
            {twoColumns}
            <Field label="Test at each row">
              <Select
                value={opts.mtTest ?? "ttest"}
                onChange={(v) => set({ mtTest: v })}
                width={260}
                options={[
                  { value: "ttest", label: "Unpaired t test (assume equal SDs)" },
                  { value: "welch", label: "Welch's t test (unequal SDs)" },
                  { value: "mannwhitney", label: "Mann-Whitney (nonparametric)" },
                ]}
              />
            </Field>
            <Field label="Multiple comparisons">
              <Select
                value={opts.fdr ?? "bky"}
                onChange={(v) => set({ fdr: v, fdrQ: v === "bky" || v === "bh" || v === "by" ? 1 : 5 })}
                width={260}
                options={[
                  { value: "bky", label: "FDR: two-stage step-up (Benjamini, Krieger, Yekutieli)" },
                  { value: "bh", label: "FDR: Benjamini-Hochberg" },
                  { value: "by", label: "FDR: Benjamini-Yekutieli" },
                  { value: "holm", label: "Holm-Šídák" },
                  { value: "sidak", label: "Šídák-Bonferroni" },
                  { value: "bonferroni", label: "Bonferroni" },
                  { value: "none", label: "None (uncorrected)" },
                ]}
              />
            </Field>
            <Field label={["bky", "bh", "by"].includes(opts.fdr ?? "bky") ? "Desired FDR Q (%)" : "Alpha (%)"}>
              <NumInput value={opts.fdrQ ?? 1} onChange={(v) => set({ fdrQ: v && v > 0 ? v : 1 })} />
            </Field>
          </>
        );
      case "auc":
        return (
          <>
            {datasetChecks}
            <Field label="Baseline (Y)">
              <NumInput value={opts.baseline ?? 0} onChange={(v) => set({ baseline: v ?? 0 })} />
            </Field>
          </>
        );
      case "kruskal":
      case "friedman":
        return (
          <>
            {datasetChecks}
            <Field label="Dunn's test: compare">
              <Select
                value={opts.dunnCompare ?? "all"}
                onChange={(v) => set({ dunnCompare: v })}
                width={220}
                options={[
                  { value: "all", label: "Every pair of groups" },
                  { value: "control", label: "Each group with a control" },
                ]}
              />
            </Field>
            {opts.dunnCompare === "control" && (
              <Field label="Control column">
                <Select value={opts.control ?? 0} onChange={(v) => set({ control: v })} options={dsOptions} width={200} />
              </Field>
            )}
            <Field label="Correction for multiple comparisons">
              <Select
                value={opts.dunnCorrection ?? "bonferroni"}
                onChange={(v) => set({ dunnCorrection: v })}
                width={220}
                options={[
                  { value: "bonferroni", label: "Bonferroni" },
                  { value: "sidak", label: "Šídák" },
                  { value: "holm", label: "Holm" },
                  { value: "holmSidak", label: "Holm-Šídák" },
                  { value: "none", label: "None (uncorrected)" },
                ]}
              />
            </Field>
            {type === "kruskal" && (
              <>
                <Check label="Test for a trend across the columns in order (Jonckheere-Terpstra)" checked={!!opts.trend} onChange={(v) => set({ trend: v })} />
                <Check label="Also run Mood's median test" checked={!!opts.medianTest} onChange={(v) => set({ medianTest: v })} />
              </>
            )}
          </>
        );
      case "descriptive":
        return datasetChecks;
      case "linreg":
        return (
          <>
            {datasetChecks}
            <LinregOptions t={t} opts={opts} set={set} />
          </>
        );
      case "twoway":
        return (
          <>
            <Field label="Multiple comparisons">
              <Select
                value={opts.postHoc ?? "sidak"}
                onChange={(v) => set({ postHoc: v })}
                width={250}
                options={[
                  { value: "sidak", label: "Šídák" },
                  { value: "tukey", label: "Tukey" },
                  { value: "bonferroni", label: "Bonferroni" },
                  { value: "fisher", label: "Fisher's LSD (no correction)" },
                  { value: "none", label: "None" },
                ]}
              />
            </Field>
            <Check label="Repeated measures: each subcolumn is one subject measured at every row (mixed-effects model; missing values allowed)" checked={!!opts.repeated} onChange={(v) => set({ repeated: v })} />
            <Field label="Compare">
              <Select
                value={opts.compare ?? "withinRows"}
                onChange={(v) => set({ compare: v })}
                width={250}
                options={[
                  { value: "withinRows", label: "Columns within each row (simple effects)" },
                  { value: "withinColumns", label: "Rows within each column" },
                  { value: "columnMeans", label: "Column means (main column effect)" },
                  { value: "rowMeans", label: "Row means (main row effect)" },
                  { value: "allCells", label: "Every cell mean with every other" },
                ]}
              />
            </Field>
          </>
        );
      case "correlation":
        return (
          <>
            <Field label="Correlation coefficient">
              <Select
                value={opts.method ?? "pearson"}
                onChange={(v) => set({ method: v })}
                options={[
                  { value: "pearson", label: "Pearson (assume Gaussian)" },
                  { value: "spearman", label: "Spearman (nonparametric)" },
                  { value: "kendall", label: "Kendall's tau (nonparametric, robust to ties)" },
                ]}
              />
            </Field>
            {t.kind === "xy" ? datasetChecks : twoColumns}
          </>
        );
      case "nonlin": {
        const groupsM = Array.from(new Set(Object.values(MODELS).map((m) => m.group)));
        const mParams = (() => {
          try {
            return nonlinModel(opts).model.params;
          } catch {
            return [];
          }
        })();
        return (
          <>
            <div className="mb-1 text-[12px] font-semibold text-[#23405f]">Choose an equation</div>
            <div className="max-h-48 overflow-auto rounded border border-sp-border">
              {groupsM.map((g) => (
                <div key={g}>
                  <div className="bg-[#eef3f9] px-2 py-0.5 text-[11px] font-semibold text-[#4f6479]">{g}</div>
                  {Object.values(MODELS)
                    .filter((m) => m.group === g)
                    .map((m) => (
                      <button key={m.id} className={`block w-full px-4 py-1 text-left text-[12px] ${opts.model === m.id && !opts.useEquation ? "bg-sp-select font-medium" : "hover:bg-[#f0f4f9]"}`} onClick={() => set({ model: m.id as ModelId, shared: [], compareParam: "", useEquation: false, constraints: undefined, initialValues: undefined })}>
                        {m.name}
                      </button>
                    ))}
                </div>
              ))}
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#607d8b]">{opts.useEquation ? "Your own equation (below)" : MODELS[opts.model ?? "log_agonist_4pl"].equation}</div>
            {datasetChecks}
            <div className="mt-3 rounded border border-sp-border bg-[#f8fafc] p-2">
              <div className="mb-1 text-[12px] font-semibold text-[#23405f]">Compare &amp; share</div>
              <Field label="Does this parameter differ between data sets?">
                <Select
                  value={opts.compareParam ?? ""}
                  onChange={(v) => set({ compareParam: v })}
                  width={200}
                  options={[{ value: "", label: "No comparison" }, ...mParams.map((p) => ({ value: p, label: p }))]}
                />
              </Field>
              <Field label="Compare with another model">
                <Select
                  value={opts.compareModel ?? ""}
                  onChange={(v) => set({ compareModel: v as ModelId | "" })}
                  width={300}
                  options={[{ value: "", label: "No model comparison" }, ...Object.values(MODELS).filter((m) => opts.useEquation || m.id !== (opts.model ?? "log_agonist_4pl")).map((m) => ({ value: m.id, label: m.name }))]}
                />
              </Field>
              <div className="mt-1 text-[12px]">Share parameters between data sets (global fit):</div>
              <div className="flex flex-wrap gap-x-3">
                {mParams.map((p) => (
                  <Check key={p} label={p} checked={(opts.shared ?? []).includes(p)} onChange={(v) => set({ shared: v ? [...(opts.shared ?? []), p] : (opts.shared ?? []).filter((x) => x !== p) })} />
                ))}
              </div>
            </div>
            <NonlinFitOptions t={t} opts={opts} set={set} />
            <Check label="Interpolate unknowns from standard curve" checked={!!opts.interpolate} onChange={(v) => set({ interpolate: v })} />
            {opts.interpolate && (
              <Field label="Unknown Y values (comma separated)">
                <TextInput value={opts.unknowns ?? ""} onChange={(v) => set({ unknowns: v })} width={220} placeholder="e.g. 25, 50, 75" />
              </Field>
            )}
          </>
        );
      }
      case "contingency":
        return <ContingencyOptions t={t} opts={opts} set={set} />;
      default: {
        const info = analysisInfo(type);
        if (info?.Options)
          return (
            <>
              <info.Options t={t} opts={opts} set={set} />
              {info.usesDatasetList && datasetChecks}
            </>
          );
        return info?.usesDatasetList ? datasetChecks : <div className="text-[12px] text-[#607d8b]">No options required.</div>;
      }
    }
  })();

  const ok = () => {
    saveAnalysis({ id: existing?.id, tableId: t.id, type, options: { ...opts, deletedDataset: undefined }, name: name.trim() || (existing && existing.type === type ? existing.name : defaultAnalysisName(type, t)) });
    close();
  };

  return (
    <Modal
      title={existing ? `Parameters: ${existing.name}` : "Analyze Data"}
      onClose={close}
      width={780}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={ok}>
            OK
          </button>
        </>
      }
    >
      <div className="flex" style={{ minHeight: 420 }}>
        <div className="w-72 shrink-0 overflow-auto border-r border-sp-border bg-[#f3f6fa] py-2">
          <div className="px-3 pb-2">
            <input className="w-full rounded border border-sp-border bg-white px-2 py-1 text-[12px] outline-none focus:border-[#1a73e8]" placeholder="Search analyses…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </div>
          <div className="flex items-center px-3 pb-1 text-[11px] text-[#5b6b7d]">
            Which analysis?
            <button className="ml-auto text-[#2f6db5] hover:underline" onClick={() => (close(), openTool("guide"))}>
              Not sure? Ask the guide
            </button>
          </div>
          {categories.map((c) => (
            <div key={c} className="mb-2">
              <div className="px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#4f6479]">{c}</div>
              {shown
                .filter((a) => a.category === c)
                .map((a) => (
                  <button key={a.type} className={`block w-full px-5 py-1 text-left text-[12.5px] ${type === a.type ? "bg-sp-select font-medium text-[#0b3d75]" : "hover:bg-[#e3eaf3]"}`} onClick={() => pick(a.type)} onDoubleClick={ok}>
                    {a.label}
                  </button>
                ))}
            </div>
          ))}
        </div>
        <div className="flex-1 p-5">
          <div className="mb-1 text-[14px] font-semibold text-[#1d3557]">{analysisInfo(type).label}</div>
          <div className="mb-3 text-[12px] text-[#607d8b]">{analysisInfo(type).description}</div>
          <div className="mb-3 text-[12px]">
            Analyze data table: <b>{t.name}</b>
          </div>
          {params}
          <ConfidenceFields opts={opts} set={set} />
          <div className="mt-4 border-t border-sp-border pt-3">
            <Field label="Results sheet name">
              <TextInput value={name} onChange={setName} placeholder={defaultAnalysisName(type, t)} width={300} />
            </Field>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Global confidence level and significance threshold, shown for every analysis. */
function ConfidenceFields({ opts, set }: { opts: AnalysisOptions; set: (patch: Partial<AnalysisOptions>) => void }) {
  const level = opts.confidenceLevel ?? 0.95;
  const alpha = opts.alpha ?? 0.05;
  const presets = [0.9, 0.95, 0.99];
  const isPreset = presets.some((p) => Math.abs(p - level) < 1e-9);
  const [custom, setCustom] = React.useState(!isPreset);
  return (
    <div className="mt-3 rounded border border-sp-border bg-[#f8fafc] p-2">
      <div className="mb-1 text-[12px] font-semibold text-[#23405f]">Confidence and significance</div>
      <Field label="Confidence level for intervals">
        <Select
          value={custom ? "custom" : String(level)}
          onChange={(v) => {
            if (v === "custom") setCustom(true);
            else {
              setCustom(false);
              set({ confidenceLevel: Number(v) });
            }
          }}
          options={[
            { value: "0.9", label: "90%" },
            { value: "0.95", label: "95%" },
            { value: "0.99", label: "99%" },
            { value: "custom", label: "Other…" },
          ]}
        />
      </Field>
      {custom && (
        <Field label="Confidence level (%)">
          <NumInput value={Math.round(level * 10000) / 100} onChange={(v) => v != null && v > 0 && v < 100 && set({ confidenceLevel: v / 100 })} />
        </Field>
      )}
      <Field label="Significance threshold (alpha)">
        <NumInput value={alpha} onChange={(v) => v != null && v > 0 && v < 1 && set({ alpha: v })} />
      </Field>
    </div>
  );
}

/** Numeric text input that allows a blank value (null). */
function NumInput({ value, onChange, width = 90 }: { value: number | null; onChange: (v: number | null) => void; width?: number }) {
  const [text, setText] = React.useState(value == null ? "" : String(value));
  return (
    <input
      className="rounded border border-sp-border bg-white px-2 py-0.5 text-[12px] outline-none focus:border-[#1a73e8]"
      style={{ width }}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.value.trim();
        if (v === "") onChange(null);
        else if (Number.isFinite(Number(v))) onChange(Number(v));
      }}
    />
  );
}
