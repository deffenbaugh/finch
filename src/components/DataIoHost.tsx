/**
 * Dialogs of the data import / export tools (import preview, find & replace, export options). They keep their
 * own small store, so opening one needs no change to the project store: call openImportPreview(),
 * openFindReplace() or openExportDialog(), and render <DataIoHost /> once in the app.
 */
import React from "react";
import { create } from "zustand";
import { ImportPreviewDialog } from "./ImportDialog";
import { PlateImportDialog } from "./PlateDialog";
import { FindReplaceDialog } from "./FindReplace";
import { ExportDialog, type ExportTarget } from "./ExportDialog";

interface DataIoState {
  importFile: { name: string; bytes: Uint8Array } | null;
  plateFile: { name: string; bytes: Uint8Array } | null;
  findTableId: string | null;
  exportTarget: ExportTarget | null;
}

export const useDataIo = create<DataIoState>(() => ({ importFile: null, plateFile: null, findTableId: null, exportTarget: null }));

export function openImportPreview(name: string, bytes: Uint8Array) {
  useDataIo.setState({ importFile: { name, bytes } });
}
export function openPlateImport(name: string, bytes: Uint8Array) {
  useDataIo.setState({ plateFile: { name, bytes }, importFile: null });
}
/** Choose a plate-reader file and open the plate map. */
export async function choosePlateFile() {
  const { openFile } = await import("../lib/io");
  const f = await openFile([{ name: "Plate reader export (CSV, TSV, Excel)", extensions: ["csv", "tsv", "txt", "xlsx", "xls"] }], true);
  if (f?.bytes) openPlateImport(f.name, f.bytes);
}
export function openFindReplace(tableId: string) {
  useDataIo.setState({ findTableId: tableId });
}
export function openExportDialog(target: ExportTarget) {
  useDataIo.setState({ exportTarget: target });
}

export function DataIoHost() {
  const { importFile, plateFile, findTableId, exportTarget } = useDataIo();
  React.useEffect(() => {
    // dropping a data file on the window opens the import preview (the desktop app reports dropped file paths)
    let off: (() => void) | undefined;
    let cancelled = false;
    import("../lib/dataActions").then(async (m) => {
      const un = await m.installFileDrop();
      if (cancelled) un?.();
      else off = un;
    });
    return () => {
      cancelled = true;
      off?.();
    };
  }, []);
  return (
    <>
      {importFile && <ImportPreviewDialog file={importFile} onClose={() => useDataIo.setState({ importFile: null })} />}
      {plateFile && <PlateImportDialog file={plateFile} onClose={() => useDataIo.setState({ plateFile: null })} />}
      {findTableId && <FindReplaceDialog tableId={findTableId} onClose={() => useDataIo.setState({ findTableId: null })} />}
      {exportTarget && <ExportDialog target={exportTarget} onClose={() => useDataIo.setState({ exportTarget: null })} />}
    </>
  );
}
