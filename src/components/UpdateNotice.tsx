import React from "react";
import { Download, X } from "lucide-react";
import type { Update } from "@tauri-apps/plugin-updater";
import { offerUpdate, onPendingUpdate, pendingUpdate } from "../lib/updates";

/** A quiet notice in the corner when the launch check found a newer Finch (desktop app only). */
export function UpdateNotice() {
  const [update, setUpdate] = React.useState<Update | null>(pendingUpdate());
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => onPendingUpdate(() => setUpdate(pendingUpdate())), []);
  if (!update || hidden) return null;
  return (
    <div
      role="status"
      className="fixed bottom-8 right-4 z-[55] flex items-center gap-3 rounded-lg border border-[#a9b8c9] bg-white py-2 pl-3 pr-2 text-[12.5px] text-[#1d2733] shadow-[0_8px_28px_rgba(0,0,0,0.25)]"
    >
      <Download size={16} className="shrink-0 text-[#2f6fbd]" aria-hidden />
      <span>Finch {update.version} is available</span>
      <button className="rounded-md bg-[#2f6fbd] px-2.5 py-1 text-[12px] text-white hover:bg-[#1f5fa8]" onClick={() => void offerUpdate(update)}>
        Update…
      </button>
      <button className="rounded p-1 text-[#7a8796] hover:bg-[#eef2f6]" title="Hide until next launch" aria-label="Hide until next launch" onClick={() => setHidden(true)}>
        <X size={14} />
      </button>
    </div>
  );
}
