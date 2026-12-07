import React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useStore } from "../store/project";
import { Modal, NumberInput, Select } from "./common";
import { getSettings, resetSettings, setSettings, type Settings } from "../lib/settings";
import { PALETTES } from "../lib/palettes";
import type { PaletteId } from "../types";

function useSettings(): Settings {
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    window.addEventListener("sp-settings", force);
    return () => window.removeEventListener("sp-settings", force);
  }, []);
  return getSettings();
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2">
      <div>
        <div className="text-[12.5px] text-[#22303f]">{label}</div>
        {hint && <div className="mt-0.5 max-w-[300px] text-[11px] leading-snug text-[#7a8796]">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const TABS = [
  ["appearance", "Appearance"],
  ["graphs", "New graphs"],
  ["general", "General"],
] as const;

export function SettingsDialog() {
  const s = useSettings();
  const close = () => useStore.getState().setDialog(null);
  const [tab, setTab] = React.useState<(typeof TABS)[number][0]>("appearance");
  return (
    <Modal
      title="Settings"
      onClose={close}
      width={640}
      footer={
        <>
          <button className="btn mr-auto" onClick={() => resetSettings()}>
            Restore defaults
          </button>
          <button className="btn btn-primary" onClick={close}>
            Done
          </button>
        </>
      }
    >
      <div className="flex" style={{ minHeight: 360 }}>
        <div className="w-40 shrink-0 border-r border-sp-border bg-[#f3f6fa] py-2">
          {TABS.map(([id, label]) => (
            <button key={id} className={`block w-full px-4 py-1.5 text-left text-[12.5px] ${tab === id ? "bg-sp-select font-medium text-[#0b3d75]" : "hover:bg-[#e3eaf3]"}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex-1 divide-y divide-[#e6ebf1] px-5 py-2">
          {tab === "appearance" && (
            <>
              <Row label="Theme" hint="Graphs always stay on a white page so they look the same as when exported.">
                <div className="flex overflow-hidden rounded-md border border-sp-border">
                  {(
                    [
                      ["light", "Light", Sun],
                      ["dark", "Dark", Moon],
                      ["system", "Match macOS", Monitor],
                    ] as const
                  ).map(([v, label, Icon]) => (
                    <button key={v} className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] ${s.theme === v ? "bg-[#1f5fa8] text-white" : "hover:bg-[#eef2f7]"}`} onClick={() => setSettings({ theme: v })}>
                      <Icon size={13} /> {label}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="Interface size" hint="Scales toolbars, tables and dialogs.">
                <Select
                  value={s.uiScale}
                  onChange={(v) => setSettings({ uiScale: v })}
                  options={[0.85, 0.9, 1, 1.1, 1.2, 1.35].map((v) => ({ value: v, label: `${Math.round(v * 100)}%` }))}
                  width={100}
                />
              </Row>
            </>
          )}
          {tab === "graphs" && (
            <>
              <div className="py-2 text-[11.5px] text-[#607d8b]">Used for graphs you create from now on. Existing graphs are not changed (use Make uniform for those).</div>
              <Row label="Font">
                <Select value={s.graphFont} onChange={(v) => setSettings({ graphFont: v })} options={["Arial", "Helvetica", "Times New Roman", "Calibri", "Verdana", "Georgia"].map((x) => ({ value: x, label: x }))} width={170} />
              </Row>
              <Row label="Base font size (pt)">
                <NumberInput value={s.graphFontSize} onChange={(v) => setSettings({ graphFontSize: Math.max(6, Math.min(36, v)) })} step={0.5} width={70} />
              </Row>
              <Row label="Color scheme">
                <Select value={s.palette} onChange={(v) => setSettings({ palette: v as PaletteId })} options={(Object.keys(PALETTES) as PaletteId[]).map((k) => ({ value: k, label: PALETTES[k].name }))} width={210} />
              </Row>
              <div className="flex gap-1 pb-2">
                {PALETTES[s.palette].colors.map((c) => (
                  <span key={c} className="h-3.5 w-6 rounded-sm" style={{ background: c }} />
                ))}
              </div>
              <Row label="Error bars">
                <Select
                  value={s.errorBar}
                  onChange={(v) => setSettings({ errorBar: v })}
                  options={[
                    { value: "auto", label: "Automatic (SD; SEM on dot plots)" },
                    { value: "sd", label: "Mean ± SD" },
                    { value: "sem", label: "Mean ± SEM" },
                    { value: "ci", label: "Mean with 95% CI" },
                  ]}
                  width={230}
                />
              </Row>
              <Row label="P values on brackets">
                <Select
                  value={s.pLabelStyle}
                  onChange={(v) => setSettings({ pLabelStyle: v })}
                  options={[
                    { value: "stars", label: "Asterisks (*, **, ns)" },
                    { value: "exact", label: "Exact (p = 0.0032)" },
                  ]}
                  width={190}
                />
              </Row>
            </>
          )}
          {tab === "general" && (
            <>
              <Row label="Show the welcome window at launch">
                <input type="checkbox" checked={s.showWelcome} onChange={(e) => setSettings({ showWelcome: e.target.checked })} />
              </Row>
              <Row label="Crash recovery" hint="Keeps a copy of unsaved changes and offers to restore it if Finch quits unexpectedly.">
                <input type="checkbox" checked={s.autosave} onChange={(e) => setSettings({ autosave: e.target.checked })} />
              </Row>
              <div className="py-3 text-[11px] text-[#7a8796]">Settings are stored on this Mac only; they are not saved inside project files.</div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
