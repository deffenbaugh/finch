use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{AboutMetadata, Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, RunEvent, WindowEvent, Wry};

/// Set once the frontend has confirmed that it is safe to quit (saved or discarded).
static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);
/// Set when the frontend is listening for close requests; before that, quitting is never blocked.
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);

/// Files the app was asked to open (Finder double-click) before the frontend was listening.
static PENDING_OPENS: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[tauri::command]
fn frontend_ready() {
    FRONTEND_READY.store(true, Ordering::SeqCst);
}

/// Return (and clear) files queued by "Open With" / double-click before the UI was ready.
#[tauri::command]
fn take_pending_opens() -> Vec<String> {
    std::mem::take(&mut *PENDING_OPENS.lock().unwrap())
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

/// Write UTF-8 text (projects, SVG, CSV) to a path the user chose in the save dialog.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents).map_err(|e| e.to_string())
}

/// Write binary data (PNG, PDF, XLSX) sent from the frontend as base64.
#[tauri::command]
fn write_binary_file(path: String, contents_b64: String) -> Result<(), String> {
    let bytes = STANDARD.decode(contents_b64).map_err(|e| e.to_string())?;
    fs::write(&path, bytes).map_err(|e| e.to_string())
}

/// Read UTF-8 text from a path the user chose in the open dialog.
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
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
            ("new_graph", "Graph of Current Data", "Shift+CmdOrCtrl+G"),
            ("new_analysis", "Analysis…", ""),
            ("new_layout", "Layout", "Shift+CmdOrCtrl+L"),
            ("new_info", "Notes Sheet", ""),
        ],
    )?;
    let file_menu = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new", "New Project…", "CmdOrCtrl+N")?)
        .item(&new_menu)
        .item(&item(app, "open", "Open…", "CmdOrCtrl+O")?)
        .item(&item(app, "open_recent", "Open Recent…", "Shift+CmdOrCtrl+O")?)
        .separator()
        .item(&item(app, "close_project", "Close Project", "")?)
        .close_window()
        .separator()
        .item(&item(app, "save", "Save", "CmdOrCtrl+S")?)
        .item(&item(app, "save_as", "Save As…", "Shift+CmdOrCtrl+S")?)
        .item(&item(app, "rename_project", "Rename Project…", "")?)
        .separator()
        .item(&item(app, "import", "Import Data (CSV, Excel)…", "Shift+CmdOrCtrl+I")?)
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

    let window_menu = SubmenuBuilder::new(app, "Window").minimize().maximize().separator().bring_all_to_front().build()?;
    let help_menu = submenu(app, "Help", &[("help_welcome", "Getting Started & Sample Data…", ""), ("help_shortcuts", "Keyboard Shortcuts", "")])?;

    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &data_menu, &stats_menu, &graph_menu, &layout_menu, &window_menu, &help_menu])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.clone());
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if must_ask() {
                    api.prevent_close();
                    let _ = window.emit("app-close-requested", ());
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
            frontend_ready,
            take_pending_opens,
            copy_graphics
        ])
        .build(tauri::generate_context!())
        .expect("error while building Finch");

    app.run(|handle, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let RunEvent::Opened { urls } = &event {
            let paths: Vec<String> = urls.iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().to_string()).collect();
            if !paths.is_empty() {
                if FRONTEND_READY.load(Ordering::SeqCst) {
                    let _ = handle.emit("open-files", paths);
                } else {
                    PENDING_OPENS.lock().unwrap().extend(paths);
                }
            }
        }
        if let RunEvent::ExitRequested { code, api, .. } = event {
            if code.is_none() && must_ask() {
                api.prevent_exit();
                let _ = handle.emit("app-close-requested", ());
            }
        }
    });
}
