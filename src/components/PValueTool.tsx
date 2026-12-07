/**
 * Correct a list of P values: a standalone tool (no data table needed). Paste or type P values, one per line
 * (optionally "name<TAB>P"), choose the correction and alpha, and copy the table of adjusted P values.
 */
import React from "react";
import { Field, Modal, NumberInput, Select } from "./common";
import { P_CORRECTION_LABEL, isFdrMethod, type PCorrectionMethod } from "../stats";
import { correctPValueList, formatP, parsePValueList, pValueRowsTsv } from "../lib/tools";
import { notify } from "../lib/actions";

const METHODS = Object.keys(P_CORRECTION_LABEL) as PCorrectionMethod[];

export function PValueTool({ onClose }: { onClose: () => void }) {
  const [text, setText] = React.useState("");
  const [method, setMethod] = React.useState<PCorrectionMethod>("holm");
  const [alpha, setAlpha] = React.useState(0.05);
  const entries = React.useMemo(() => parsePValueList(text), [text]);
  const okAlpha = alpha > 0 && alpha < 1;
  const { rows, result } = React.useMemo(() => correctPValueList(entries, method, okAlpha ? alpha : 0.05), [entries, method, alpha, okAlpha]);
  const fdr = isFdrMethod(method);
  const nDisc = rows.filter((r) => r.discovery).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pValueRowsTsv(rows, method));
      notify("Table copied (tab-separated): paste it into a spreadsheet.");
    } catch (e) {
      notify(`Could not copy: ${(e as Error).message}`);
    }
  };
  return (
    <Modal
      title="Correct a list of P values"
      onClose={onClose}
      width={680}
      footer={
        <>
          <button className="btn" disabled={!rows.length} onClick={copy}>
            Copy as TSV
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="flex gap-4 p-4 text-[12.5px]">
        <div className="flex w-[230px] shrink-0 flex-col">
          <label className="mb-1 text-[#3b4a5c]" htmlFor="pv-list">
            P values, one per line (a name, a tab, then the P value also works)
          </label>
          <textarea
            id="pv-list"
            className="insp-input h-[260px] w-full resize-none font-mono text-[12px]"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"0.012\n0.03\nGene B\t0.0004"}
            spellCheck={false}
          />
          <Field label="Method">
            <Select value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: P_CORRECTION_LABEL[m] }))} width={150} />
          </Field>
          <Field label={fdr ? "False discovery rate (Q)" : "Alpha"}>
            <NumberInput value={alpha} onChange={setAlpha} step={0.01} width={80} />
          </Field>
          {!okAlpha && <p className="text-[11px] text-[#8a5300]">Enter a value between 0 and 1 (0.05 is used meanwhile).</p>}
        </div>
        <div className="min-w-0 flex-1">
          {rows.length ? (
            <>
              <p className="mb-2 text-[#1d3557]" aria-live="polite">
                {nDisc} of {result.m} P value{result.m === 1 ? "" : "s"} {nDisc === 1 ? "is a discovery" : "are discoveries"} ({P_CORRECTION_LABEL[method]}, {fdr ? "Q" : "alpha"} = {okAlpha ? alpha : 0.05}).
              </p>
              <div className="max-h-[300px] overflow-auto rounded border border-sp-border">
                <table className="w-full border-collapse text-[12px]">
                  <thead className="sticky top-0 bg-[#eef2f7] text-left">
                    <tr>
                      <th className="px-2 py-1 font-semibold">Name</th>
                      <th className="px-2 py-1 text-right font-semibold">P value</th>
                      <th className="px-2 py-1 text-right font-semibold">{fdr ? "q value" : "Adjusted P"}</th>
                      <th className="px-2 py-1 font-semibold">Discovery?</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i} className={r.discovery ? "bg-[#eef8ee]" : i % 2 ? "bg-[#fafbfc]" : ""}>
                        <td className="max-w-[180px] truncate px-2 py-0.5" title={r.name}>
                          {r.name}
                        </td>
                        <td className="px-2 py-0.5 text-right font-mono">{formatP(r.p)}</td>
                        <td className="px-2 py-0.5 text-right font-mono">{formatP(r.adjusted)}</td>
                        <td className="px-2 py-0.5">{r.problem ? <span className="text-[#8a5300]">{r.problem}: left out</span> : r.discovery ? "Yes" : "No"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] text-[#7a8796]">
                {fdr ? "q values: the smallest false discovery rate at which each test would count as a discovery." : "Adjusted P values: compare each with alpha; the chance of any false positive in the family stays at alpha or below."}
              </p>
            </>
          ) : (
            <p className="mt-8 text-center text-[#8a97a6]">Type or paste P values on the left.</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
