use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::fs;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::menu::{AboutMetadata, Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, EventTarget, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};

/// Set once the frontend has confirmed that it is safe to quit (saved or discarded).
static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);
/// Set when the frontend is listening for close requests; before that, quitting is never blocked.
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);

/// Files the app was asked to open (Finder double-click) before the frontend was listening.
static PENDING_OPENS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Numbers the extra project windows ("project-1", "project-2", …).
static WINDOW_SEQ: AtomicUsize = AtomicUsize::new(0);

/// The File ▸ Open Recent submenu, rebuilt whenever the recent-projects list changes.
struct RecentMenu(Mutex<Option<Submenu<Wry>>>);

/// The window that should receive a menu command or a file to open: the focused one, else the main
/// window, else any open window.
fn target_window(app: &AppHandle) -> Option<String> {
    let windows = app.webview_windows();
    if let Some((label, _)) = windows.iter().find(|(_, w)| w.is_focused().unwrap_or(false)) {
        return Some(label.clone());
    }
    if windows.contains_key("main") {
        return Some("main".into());
    }
    windows.keys().next().cloned()
}

/// Send an event to one window only (every window has its own project).
fn emit_to_target<S: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: S) {
    match target_window(app) {
        Some(label) => {
            let _ = app.emit_to(EventTarget::webview_window(label), event, payload);
        }
        None => {
            let _ = app.emit(event, payload);
        }
    }
}

/// Open another project window. `query` is the page's startup parameters (e.g. "new=1" or "open=<path>").
#[tauri::command]
async fn open_window(app: AppHandle, query: String) -> Result<String, String> {
    let n = WINDOW_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("project-{n}");
    let url = if query.is_empty() { "index.html".to_string() } else { format!("index.html?{query}") };
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))
        .title("Finch")
        .inner_size(1360.0, 860.0)
        .min_inner_size(1024.0, 680.0)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(label)
}

/// Labels of all open project windows.
#[tauri::command]
fn window_labels(app: AppHandle) -> Vec<String> {
    let mut v: Vec<String> = app.webview_windows().keys().cloned().collect();
    v.sort();
    v
}

/// Crash-recovery snapshots live in <app data>/recovery/<id>.json.
fn recovery_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("recovery"))
}

fn valid_recovery_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[tauri::command]
fn recovery_write(app: AppHandle, id: String, contents: String) -> Result<(), String> {
    if !valid_recovery_id(&id) {
        return Err("invalid recovery id".into());
    }
    let dir = recovery_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_atomic(&dir.join(format!("{id}.json")).to_string_lossy(), contents.as_bytes())
}

#[derive(serde::Serialize)]
struct RecoveryEntry {
    id: String,
    contents: String,
}

/// Every snapshot on disk (unreadable files are skipped).
#[tauri::command]
fn recovery_list(app: AppHandle) -> Vec<RecoveryEntry> {
    let Ok(dir) = recovery_dir(&app) else { return Vec::new() };
    let Ok(entries) = fs::read_dir(&dir) else { return Vec::new() };
    let mut out = Vec::new();
    for e in entries.flatten() {
        let path = e.path();
        if path.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|x| x.to_str()).map(|x| x.to_string()) else { continue };
        if !valid_recovery_id(&id) {
            continue;
        }
        if let Ok(contents) = fs::read_to_string(&path) {
            out.push(RecoveryEntry { id, contents });
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

#[tauri::command]
fn recovery_remove(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_recovery_id(&id) {
        return Err("invalid recovery id".into());
    }
    let path = recovery_dir(&app)?.join(format!("{id}.json"));
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// "<folder>/<name> (backup).<ext>" for "<folder>/<name>.<ext>".
fn backup_path(path: &str) -> std::path::PathBuf {
    let p = std::path::Path::new(path);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "project".into());
    let name = match p.extension() {
        Some(ext) => format!("{stem} (backup).{}", ext.to_string_lossy()),
        None => format!("{stem} (backup)"),
    };
    p.with_file_name(name)
}

/// Copy the current version of a file to "<name> (backup).<ext>" in the same folder before it is
/// replaced. Returns the backup's path, or None when there was no file to back up.
#[tauri::command]
fn make_backup(path: String) -> Result<Option<String>, String> {
    let src = std::path::Path::new(&path);
    if !src.is_file() {
        return Ok(None);
    }
    let bytes = fs::read(src).map_err(|e| e.to_string())?;
    let dest = backup_path(&path);
    let dest_s = dest.to_string_lossy().to_string();
    write_atomic(&dest_s, &bytes)?;
    Ok(Some(dest_s))
}

#[derive(serde::Deserialize)]
struct RecentItem {
    path: String,
    label: String,
}

fn fill_recent(app: &AppHandle, sub: &Submenu<Wry>, items: &[RecentItem]) -> tauri::Result<()> {
    for it in sub.items()? {
        sub.remove(&it)?;
    }
    if items.is_empty() {
        sub.append(&MenuItemBuilder::with_id("recent_none", "No Recent Projects").enabled(false).build(app)?)?;
    }
    for it in items.iter().take(15) {
        sub.append(&MenuItemBuilder::with_id(format!("recent::{}", it.path), &it.label).build(app)?)?;
    }
    sub.append(&PredefinedMenuItem::separator(app)?)?;
    sub.append(&item(app, "open_recent", "Show All…", "Shift+CmdOrCtrl+O")?)?;
    let mut clear = MenuItemBuilder::with_id("recent_clear", "Clear Menu");
    if items.is_empty() {
        clear = clear.enabled(false);
    }
    sub.append(&clear.build(app)?)?;
    Ok(())
}

/// Keep File ▸ Open Recent in step with the recent-projects list kept by the frontend.
#[tauri::command]
fn set_recent_menu(app: AppHandle, items: Vec<RecentItem>) -> Result<(), String> {
    let state = app.state::<RecentMenu>();
    let guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(sub) = guard.as_ref() {
        fill_recent(&app, sub, &items).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn frontend_ready() {
    FRONTEND_READY.store(true, Ordering::SeqCst);
}

/// Return (and clear) files queued by "Open With" / double-click before the UI was ready.
#[tauri::command]
fn take_pending_opens() -> Vec<String> {
    // a poisoned lock still holds the list; never panic here
    std::mem::take(&mut *PENDING_OPENS.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Put a graph on the system clipboard as PDF (vector), PNG and SVG so that
/// PowerPoint, Keynote, Affinity, Illustrator and Word all paste it at full quality.
#[tauri::command]
async fn copy_graphics(app: AppHandle, pdf_b64: String, png_b64: String, svg: String) -> Result<(), String> {
    let pdf = STANDARD.decode(pdf_b64).map_err(|e| e.to_string())?;
    let png = STANDARD.decode(png_b64).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            use objc2_app_kit::{NSPasteboard, NSPasteboardTypePDF, NSPasteboardTypePNG};
            use objc2_foundation::{NSData, NSString};
            unsafe {
                let pb = NSPasteboard::generalPasteboard();
                pb.clearContents();
                let ok_pdf = !pdf.is_empty() && pb.setData_forType(Some(&NSData::with_bytes(&pdf)), NSPasteboardTypePDF);
                let ok_png = !png.is_empty() && pb.setData_forType(Some(&NSData::with_bytes(&png)), NSPasteboardTypePNG);
                let svg_type = NSString::from_str("public.svg-image");
                let _ = pb.setData_forType(Some(&NSData::with_bytes(svg.as_bytes())), &svg_type);
                let _ = tx.send(ok_pdf || ok_png);
            }
        })
        .map_err(|e| e.to_string())?;
        return match rx.recv() {
            Ok(true) => Ok(()),
            _ => Err("The clipboard rejected the picture".into()),
        };
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, pdf, png, svg);
        Err("Copying vector graphics is only supported on macOS".into())
    }
}

fn must_ask() -> bool {
    FRONTEND_READY.load(Ordering::SeqCst) && !ALLOW_EXIT.load(Ordering::SeqCst)
}

/// Write a file safely: the data goes to a temporary file in the same folder, is flushed to disk, and
/// then replaces the target in one step. A crash or a full disk mid-write leaves the old file intact.
fn write_atomic(path: &str, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let target = std::path::Path::new(path);
    let dir = match target.parent() {
        Some(d) if !d.as_os_str().is_empty() => d.to_path_buf(),
        _ => std::path::PathBuf::from("."),
    };
    let name = target.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = dir.join(format!(".{}.{}-{}.tmp", name, std::process::id(), nanos));
    let result = (|| -> std::io::Result<()> {
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        // keep the permissions of the file being replaced
        if let Ok(meta) = fs::metadata(target) {
            let _ = fs::set_permissions(&tmp, meta.permissions());
        }
        fs::rename(&tmp, target)?;
        if let Ok(d) = fs::File::open(&dir) {
            let _ = d.sync_all();
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| e.to_string())
}

/// Write UTF-8 text (projects, SVG, CSV) to a path the user chose in the save dialog.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    write_atomic(&path, contents.as_bytes())
}

/// Write binary data (PNG, PDF, XLSX) sent from the frontend as base64.
#[tauri::command]
fn write_binary_file(path: String, contents_b64: String) -> Result<(), String> {
    let bytes = STANDARD.decode(contents_b64).map_err(|e| e.to_string())?;
    write_atomic(&path, &bytes)
}

/// Windows-1252 characters for bytes 0x80–0x9F (the rest of the range is Latin-1).
const CP1252_HIGH: [u16; 32] = [
    0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
    0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
];

fn decode_utf16(bytes: &[u8], big_endian: bool) -> String {
    let units: Vec<u16> = bytes
        .chunks(2)
        .filter(|c| c.len() == 2)
        .map(|c| if big_endian { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) })
        .collect();
    String::from_utf16_lossy(&units)
}

/// Text from file bytes: UTF-8 (with or without a byte-order mark), UTF-16 with a byte-order mark,
/// or else Windows-1252 / Latin-1 (older Excel CSV files), so "µ" or "°" are never lost.
fn decode_text(bytes: Vec<u8>) -> String {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return decode_utf16(&bytes[2..], false);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return decode_utf16(&bytes[2..], true);
    }
    match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => e
            .into_bytes()
            .iter()
            .map(|&b| if (0x80..0xA0).contains(&b) { char::from_u32(CP1252_HIGH[(b - 0x80) as usize] as u32).unwrap_or('\u{FFFD}') } else { b as char })
            .collect(),
    }
}

/// Read text from a path the user chose in the open dialog (any common encoding; see decode_text).
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(decode_text(bytes))
}

/// Read a binary file (e.g. .xlsx) and return it base64-encoded.
#[tauri::command]
fn read_binary_file(path: String) -> Result<String, String> {
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(bytes))
}

/// Does a file still exist? (used by the Open Recent list)
#[tauri::command]
fn file_exists(path: String) -> bool {
    std::path::Path::new(&path).exists()
}

/// Last-modified time of a file in milliseconds since 1970 (None if it is missing).
#[tauri::command]
fn file_modified(path: String) -> Option<u64> {
    let m = fs::metadata(&path).ok()?.modified().ok()?;
    m.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

/// Quit after the frontend has handled unsaved changes.
#[tauri::command]
fn quit_app(app: AppHandle) {
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Quit and start again, after an update was installed (the page has already handled unsaved changes).
#[tauri::command]
fn restart_app(app: AppHandle) {
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    app.restart();
}

fn item(app: &AppHandle, id: &str, label: &str, accel: &str) -> tauri::Result<MenuItem<Wry>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if !accel.is_empty() {
        b = b.accelerator(accel);
    }
    b.build(app)
}

/// Build a submenu from (id, label, accelerator) rows; an empty id inserts a separator.
fn submenu(app: &AppHandle, title: &str, rows: &[(&str, &str, &str)]) -> tauri::Result<Submenu<Wry>> {
    let mut b = SubmenuBuilder::new(app, title);
    for (id, label, accel) in rows {
        if id.is_empty() {
            b = b.separator();
        } else {
            b = b.item(&item(app, id, label, accel)?);
        }
    }
    b.build()
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let about = AboutMetadata {
        name: Some("Finch".into()),
        version: Some(env!("CARGO_PKG_VERSION").into()),
        comments: Some("Biostatistics and publication-quality scientific graphs".into()),
        ..Default::default()
    };
    let app_menu = SubmenuBuilder::new(app, "Finch")
        .about(Some(about))
        .item(&item(app, "check_updates", "Check for Updates…", "")?)
        .separator()
        .item(&item(app, "settings", "Settings…", "CmdOrCtrl+,")?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&item(app, "quit", "Quit Finch", "CmdOrCtrl+Q")?)
        .build()?;

    let export_menu = submenu(
        app,
        "Export",
        &[
            ("export_png", "Graph or Layout as PNG (600 dpi)…", ""),
            ("export_pdf", "Graph or Layout as PDF…", ""),
            ("export_svg", "Graph or Layout as SVG…", ""),
            ("", "", ""),
            ("export_csv", "Data Table as CSV…", ""),
            ("export_xlsx", "Data Table as Excel Workbook…", ""),
            ("export_workbook", "Whole Project as Excel Workbook…", ""),
            ("", "", ""),
            ("export_all_png", "All Graphs as PNG…", ""),
            ("export_all_pdf", "All Graphs as PDF…", ""),
            ("export_all_svg", "All Graphs as SVG…", ""),
        ],
    )?;
    let new_menu = submenu(
        app,
        "New",
        &[
            ("new_table", "Data Table and Graph…", "Shift+CmdOrCtrl+T"),
            ("new_graph", "Graph…", "Shift+CmdOrCtrl+G"),
            ("new_analysis", "Analysis…", ""),
            ("new_layout", "Layout", "Shift+CmdOrCtrl+L"),
            ("new_info", "Notes Sheet", ""),
        ],
    )?;
    let recent_menu = SubmenuBuilder::new(app, "Open Recent").build()?;
    fill_recent(app, &recent_menu, &[])?;
    if let Some(state) = app.try_state::<RecentMenu>() {
        *state.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(recent_menu.clone());
    }
    let file_menu = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new", "New Project…", "CmdOrCtrl+N")?)
        .item(&new_menu)
        .item(&item(app, "open", "Open…", "CmdOrCtrl+O")?)
        .item(&recent_menu)
        .separator()
        .item(&item(app, "close_project", "Close Project", "")?)
        .close_window()
        .separator()
        .item(&item(app, "save", "Save", "CmdOrCtrl+S")?)
        .item(&item(app, "save_as", "Save As…", "Shift+CmdOrCtrl+S")?)
        .item(&item(app, "revert", "Revert to Saved…", "")?)
        .item(&item(app, "rename_project", "Rename Project…", "")?)
        .item(&item(app, "reuse_project", "Reuse with New Data…", "")?)
        .separator()
        .item(&item(app, "import", "Import Data with Preview…", "Shift+CmdOrCtrl+I")?)
        .item(&item(app, "import_quick", "Import Data without Preview…", "")?)
        .item(&item(app, "export_options", "Export with Options…", "Shift+CmdOrCtrl+E")?)
        .item(&export_menu)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&item(app, "undo", "Undo", "CmdOrCtrl+Z")?)
        .item(&item(app, "redo", "Redo", "Shift+CmdOrCtrl+Z")?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&item(app, "paste_transpose", "Paste Transposed", "Shift+CmdOrCtrl+V")?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .separator()
        .item(&item(app, "find_replace", "Find and Replace…", "CmdOrCtrl+F")?)
        // no shortcuts here: ⌘D is Duplicate Sheet (it fills down when several grid rows are selected) and
        // the data grid answers ⌘R itself
        .item(&item(app, "fill_down", "Fill Down", "")?)
        .item(&item(app, "fill_right", "Fill Right", "")?)
        .separator()
        .item(&item(app, "duplicate_sheet", "Duplicate Sheet", "CmdOrCtrl+D")?)
        .item(&item(app, "rename_sheet", "Rename Sheet…", "")?)
        .item(&item(app, "delete_sheet", "Delete Sheet…", "")?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "View")
        .item(&item(app, "zoom_in", "Zoom In", "CmdOrCtrl+=")?)
        .item(&item(app, "zoom_out", "Zoom Out", "CmdOrCtrl+-")?)
        .item(&item(app, "zoom_actual", "Actual Size", "CmdOrCtrl+0")?)
        .separator()
        .item(&item(app, "toggle_navigator", "Show / Hide Navigator", "Alt+CmdOrCtrl+1")?)
        .item(&item(app, "toggle_toolbar", "Show / Hide Toolbar", "Alt+CmdOrCtrl+T")?)
        .item(&item(app, "toggle_inspector", "Show / Hide Inspector", "Alt+CmdOrCtrl+I")?)
        .separator()
        .item(&item(app, "prev_sheet", "Previous Sheet", "Alt+CmdOrCtrl+Up")?)
        .item(&item(app, "next_sheet", "Next Sheet", "Alt+CmdOrCtrl+Down")?)
        .item(&item(app, "go_table", "Show Source Data", "")?)
        .item(&item(app, "go_graph", "Show Linked Graph", "")?)
        .separator()
        .fullscreen()
        .build()?;

    let data_menu = submenu(
        app,
        "Data",
        &[
            ("insert_row", "Insert Row Above", ""),
            ("delete_rows", "Delete Selected Rows", ""),
            ("add_dataset", "Add Column", ""),
            ("", "", ""),
            ("clear", "Clear Selected Cells", ""),
            ("exclude", "Exclude / Include Values", "CmdOrCtrl+E"),
            ("", "", ""),
            ("sort_x", "Sort Rows by X / Row Title", ""),
            ("sort_title", "Sort Rows by Row Title", ""),
            ("reverse_rows", "Reverse Row Order", ""),
            ("", "", ""),
            ("create_series", "Fill with Series…", ""),
            ("transform", "Transform Values…", ""),
            ("exclude_outliers", "Detect and Exclude Outliers", ""),
        ],
    )?;

    let describe_menu = submenu(
        app,
        "Describe",
        &[
            ("an_descriptive", "Descriptive Statistics…", ""),
            ("an_normality", "Normality Tests…", ""),
            ("an_outliers", "Outlier Detection…", ""),
            ("an_freqdist", "Frequency Distribution / Histogram…", ""),
        ],
    )?;
    let compare_menu = submenu(
        app,
        "Compare Groups",
        &[
            ("an_onesample", "One Group vs. a Value…", ""),
            ("an_ttest", "Two Groups (t Test, Mann-Whitney, Wilcoxon)…", ""),
            ("an_oneway", "Three or More Groups (ANOVA, Kruskal-Wallis)…", ""),
            ("an_twoway", "Two Factors (Two-Way ANOVA)…", ""),
            ("an_multiplet", "Row-by-Row t Tests…", ""),
            ("an_nested", "Nested (Hierarchical) Comparison…", ""),
        ],
    )?;
    let relate_menu = submenu(
        app,
        "Relationships & Curves",
        &[
            ("an_correlation", "Correlation…", ""),
            ("an_linreg", "Linear Regression…", ""),
            ("an_nonlin", "Curve Fitting (Nonlinear Regression)…", "Shift+CmdOrCtrl+R"),
            ("an_auc", "Area Under the Curve…", ""),
        ],
    )?;
    let counts_menu = submenu(
        app,
        "Counts & Survival",
        &[
            ("an_contingency", "Chi-Square / Fisher's Exact Test…", ""),
            ("an_roc", "ROC Curve…", ""),
            ("", "", ""),
            ("an_survival", "Kaplan-Meier Survival…", ""),
            ("an_cox", "Cox Regression…", ""),
        ],
    )?;
    let multi_menu = submenu(
        app,
        "Multivariable",
        &[
            ("an_multreg", "Multiple Linear Regression…", ""),
            ("an_logistic", "Logistic Regression…", ""),
            ("an_corrmatrix", "Correlation Matrix…", ""),
        ],
    )?;
    let stats_menu = SubmenuBuilder::new(app, "Statistics")
        .item(&item(app, "analyze", "Choose Analysis…", "Shift+CmdOrCtrl+A")?)
        .separator()
        .item(&describe_menu)
        .item(&compare_menu)
        .item(&relate_menu)
        .item(&counts_menu)
        .item(&multi_menu)
        .build()?;

    let graph_menu = submenu(
        app,
        "Graph",
        &[
            ("format_graph", "Graph Options…", "Shift+CmdOrCtrl+F"),
            ("format_axes", "Y Axis…", ""),
            ("format_xaxis", "X Axis…", ""),
            ("format_data", "Data Set Styles…", ""),
            ("format_legend", "Legend…", ""),
            ("", "", ""),
            ("insert_text", "Add Text", "Alt+CmdOrCtrl+X"),
            ("insert_pvalues", "Add Significance Brackets", ""),
            ("insert_at_risk", "Add Number-at-Risk Table", ""),
            ("", "", ""),
            ("font_larger", "Larger Text", "CmdOrCtrl+]"),
            ("font_smaller", "Smaller Text", "CmdOrCtrl+["),
            ("thicker_axes", "Thicker Axes", ""),
            ("thinner_axes", "Thinner Axes", ""),
            ("", "", ""),
            ("swap_errors", "Cycle Error Bars (SD / SEM / CI)", ""),
            ("reset_styles", "Reset Data Set Styles", ""),
        ],
    )?;

    let align_menu = submenu(
        app,
        "Align",
        &[
            ("align_left", "Left Edges", ""),
            ("align_hcenter", "Horizontal Centers", ""),
            ("align_right", "Right Edges", ""),
            ("", "", ""),
            ("align_top", "Top Edges", ""),
            ("align_vcenter", "Vertical Centers", ""),
            ("align_bottom", "Bottom Edges", ""),
        ],
    )?;
    let layout_menu = SubmenuBuilder::new(app, "Layout")
        .item(&item(app, "new_layout", "New Layout", "")?)
        .separator()
        .item(&align_menu)
        .item(&item(app, "distribute_h", "Distribute Horizontally", "")?)
        .item(&item(app, "distribute_v", "Distribute Vertically", "")?)
        .item(&item(app, "same_size", "Make Same Size", "")?)
        .item(&item(app, "center_page", "Center on Page", "")?)
        .separator()
        .item(&item(app, "bring_front", "Bring to Front", "")?)
        .item(&item(app, "send_back", "Send to Back", "")?)
        .separator()
        .item(&item(app, "auto_arrange", "Tidy into Grid", "")?)
        .item(&item(app, "select_all_panels", "Select All Graphs on Page", "")?)
        .build()?;

    let tools_menu = submenu(app, "Tools", &[("tool_guide", "Which Test Should I Use?…", ""), ("tool_power", "Power and Sample Size…", ""), ("tool_pvalues", "Correct a List of P Values…", ""), ("tool_methods", "Methods Paragraph…", ""), ("tool_history", "Change History…", "")])?;

    let window_menu = SubmenuBuilder::new(app, "Window").minimize().maximize().separator().bring_all_to_front().build()?;
    let help_menu = submenu(app, "Help", &[("help_welcome", "Getting Started & Sample Data…", ""), ("help_shortcuts", "Keyboard Shortcuts", "")])?;

    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &data_menu, &stats_menu, &graph_menu, &layout_menu, &tools_menu, &window_menu, &help_menu])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(RecentMenu(Mutex::new(None)))
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            // only the frontmost window acts on a menu command
            emit_to_target(app, "menu", event.id().0.clone());
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if must_ask() {
                    api.prevent_close();
                    let _ = window.emit_to(EventTarget::webview_window(window.label()), "window-close-requested", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            write_text_file,
            write_binary_file,
            read_text_file,
            file_modified,
            read_binary_file,
            file_exists,
            quit_app,
            restart_app,
            frontend_ready,
            take_pending_opens,
            copy_graphics,
            open_window,
            window_labels,
            recovery_write,
            recovery_list,
            recovery_remove,
            make_backup,
            set_recent_menu
        ])
        .build(tauri::generate_context!());
    let app = match built {
        Ok(app) => app,
        Err(e) => {
            eprintln!("Finch could not start: {e}");
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let RunEvent::Opened { urls } = &event {
            let paths: Vec<String> = urls.iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().to_string()).collect();
            if !paths.is_empty() {
                if FRONTEND_READY.load(Ordering::SeqCst) {
                    emit_to_target(handle, "open-files", paths);
                } else {
                    PENDING_OPENS.lock().unwrap_or_else(|e| e.into_inner()).extend(paths);
                }
            }
        }
        if let RunEvent::ExitRequested { code, api, .. } = event {
            if code.is_none() && must_ask() {
                api.prevent_exit();
                emit_to_target(handle, "app-close-requested", ());
            }
        }
    });
}
