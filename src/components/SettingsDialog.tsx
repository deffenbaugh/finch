import React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useStore } from "../store/project";
import { Modal, Select, useRowLabel } from "./common";
import { getSettings, resetSettings, setSettings, type Settings } from "../lib/settings";
import { GraphPrefsPanel } from "./GraphPrefs";
import { getWorkflowPrefs, setWorkflowPrefs } from "../lib/workflowPrefs";

function useSettings(): Settings {
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    window.addEventListener("sp-settings", force);
    return () => window.removeEventListener("sp-settings", force);
  }, []);
  return getSettings();
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const { ref, labelId } = useRowLabel();
  return (
    <div className="flex items-start justify-between gap-6 py-2" ref={ref}>
      <div>
        <div className="text-[12.5px] text-[#22303f]" id={labelId}>{label}</div>
        {hint && <div className="mt-0.5 max-w-[300px] text-[11px] leading-snug text-[#7a8796]">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const TABS = [
  ["appearance", "Appearance"],
  ["graphs", "Graph preferences"],
  ["general", "General"],
] as const;

export function SettingsDialog() {
  const s = useSettings();
  const w = getWorkflowPrefs();
  const close = () => useStore.getState().setDialog(null);
  const [tab, setTab] = React.useState<(typeof TABS)[number][0]>("appearance");
  return (
    <Modal
      title="Settings"
      onClose={close}
      width={tab === "graphs" ? 1060 : 640}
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
          {tab === "graphs" && <GraphPrefsPanel />}
          {tab === "general" && (
            <>
              <Row label="Show the welcome window at launch">
                <input type="checkbox" checked={s.showWelcome} onChange={(e) => setSettings({ showWelcome: e.target.checked })} />
              </Row>
              <Row label="Check for updates automatically" hint="When Finch starts (at most once a day), it asks GitHub whether a newer version exists and tells you if there is one. No project data is sent. You can always use Finch ▸ Check for Updates.">
                <input type="checkbox" checked={s.checkUpdates} onChange={(e) => setSettings({ checkUpdates: e.target.checked })} />
              </Row>
              <Row label="Crash recovery" hint="Keeps a copy of unsaved changes and offers to restore it if Finch quits unexpectedly.">
                <input type="checkbox" checked={s.autosave} onChange={(e) => setSettings({ autosave: e.target.checked })} />
              </Row>
              <Row label="Keep a backup copy when saving" hint="Before a project file is saved over, its previous version is copied to “<name> (backup).finch” in the same folder.">
                <input type="checkbox" checked={w.keepBackup} onChange={(e) => setWorkflowPrefs({ keepBackup: e.target.checked })} />
              </Row>
              <Row label="Open projects in a new window" hint="New Project and Open use a separate window when the current window already holds a project, so you can work on several projects at once.">
                <input type="checkbox" checked={w.newWindows} onChange={(e) => setWorkflowPrefs({ newWindows: e.target.checked })} />
              </Row>
              <div className="py-3 text-[11px] text-[#7a8796]">Settings are stored on this Mac only; they are not saved inside project files.</div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
