mod qbank_pin;
pub mod commands;
pub mod platform;
pub mod protocols;
pub mod runtime;

use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::{DEFAULT_TILE_CACHE_MAX_BYTES, PdfEngine};
use ash_core::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use runtime::background::BackgroundServicesController;
use runtime::state::{AppState, DbManager};
#[cfg(windows)]
use commands::ui_prefs::legacy;
use protocols::ashmedia::{DEFAULT_MEDIA_CACHE_MAX_BYTES, MediaTileCache};
use std::collections::HashSet;
#[cfg(not(target_os = "android"))]
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex, RwLock};
use tauri::Manager;
use tauri::utils::config::WindowConfig;

pub(crate) fn is_symlink_or_reparse(md: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    md.file_type().is_symlink()
}

#[cfg(not(target_os = "android"))]
fn is_tauri_workspace_root(dir: &Path) -> bool {
    dir.join("Cargo.toml").is_file() && dir.join("src-tauri").is_dir()
}

#[cfg(not(target_os = "android"))]
fn infer_cargo_workspace_root(exe_dir: &Path) -> Option<PathBuf> {
    for ancestor in exe_dir.ancestors() {
        let is_target = ancestor
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("target"));
        if !is_target {
            continue;
        }

        let candidate = ancestor.parent()?;
        if is_tauri_workspace_root(candidate) {
            return Some(candidate.to_path_buf());
        }

        let is_src_tauri = candidate
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("src-tauri"));
        if is_src_tauri
            && let Some(workspace_root) = candidate.parent()
            && is_tauri_workspace_root(workspace_root)
        {
            return Some(workspace_root.to_path_buf());
        }
    }
    None
}

#[cfg(not(target_os = "android"))]
fn resolve_desktop_project_root_from(
    args: &[String],
    exe_path: Option<&Path>,
    current_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    let mut explicit_arg: Option<PathBuf> = None;
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        let raw_val = if arg == "--ash-project-root" {
            iter.next()
                .ok_or_else(|| "missing value for --ash-project-root".to_string())?
                .as_str()
        } else if let Some(val) = arg.strip_prefix("--ash-project-root=") {
            val
        } else {
            continue;
        };

        if explicit_arg.is_some() {
            return Err("duplicate --ash-project-root arguments are rejected".into());
        }
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            return Err("empty value for --ash-project-root".into());
        }
        explicit_arg = Some(PathBuf::from(trimmed));
    }
    if let Some(root) = explicit_arg {
        return Ok(root);
    }

    let exe_dir = exe_path
        .and_then(Path::parent)
        .filter(|dir| !dir.as_os_str().is_empty());

    if let Some(exe_dir) = exe_dir {
        let cfg_file = exe_dir.join("ash-project-root.txt");
        if cfg_file.is_file() {
            let raw = std::fs::read_to_string(&cfg_file)
                .map_err(|e| format!("read {}: {e}", cfg_file.display()))?;
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(format!("empty {}", cfg_file.display()));
            }
            return Ok(PathBuf::from(trimmed));
        }

        if let Some(workspace_root) = infer_cargo_workspace_root(exe_dir) {
            return Ok(workspace_root);
        }
        return Ok(exe_dir.to_path_buf());
    }

    if let Some(cwd) = current_dir {
        return Ok(cwd.to_path_buf());
    }

    Err("unable to resolve desktop project root".into())
}

#[cfg(not(target_os = "android"))]
fn resolve_desktop_project_root() -> Result<PathBuf, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let exe_path = std::env::current_exe().ok();
    let current_dir = std::env::current_dir().ok();
    resolve_desktop_project_root_from(&args, exe_path.as_deref(), current_dir.as_deref())
}

fn init_storage_layout<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) -> Result<StorageLayout, String> {
    #[cfg(target_os = "android")]
    {
        let data_dir = _app
            .path()
            .app_local_data_dir()
            .map_err(|e| format!("resolve app_local_data_dir failed: {e}"))?;
        let files_dir = if data_dir.ends_with("files") {
            data_dir
        } else {
            let candidate = data_dir.join("files");
            std::fs::create_dir_all(&candidate)
                .map_err(|e| format!("create android files dir failed: {e}"))?;
            candidate
        };
        ash_storage::resolve_android_data_root(&files_dir).map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let root = resolve_desktop_project_root()?;
        ash_storage::resolve_windows_data_root(&root).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
fn prepare_webview_directory(layout: &StorageLayout) -> std::io::Result<PathBuf> {
    let path = layout.root.join("webview");
    // Không cho junction hoặc symlink chuyển hồ sơ ra ngoài gốc dữ liệu đã kiểm tra.
    if let Err(error) = std::fs::create_dir(&path)
        && error.kind() != std::io::ErrorKind::AlreadyExists
    {
        return Err(error);
    }
    // WebView2 tự tạo EBWebView bên dưới. Kiểm tra cả điểm này khi mở lại.
    for dir in [&path, &path.join("EBWebView")] {
        let metadata = match std::fs::symlink_metadata(dir) {
            Err(e) if dir != &path && e.kind() == std::io::ErrorKind::NotFound => continue,
            result => result?,
        };
        if !metadata.is_dir() || is_symlink_or_reparse(&metadata) {
            return Err(std::io::Error::other("Thư mục dữ liệu WebView2 không hợp lệ"));
        }
    }
    Ok(path)
}

fn main_window_config(config: &tauri::Config) -> Result<&WindowConfig, &'static str> {
    config
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or("missing main window configuration")
}

#[cfg(any(target_os = "android", test))]
fn main_window_to_restore(
    config: &tauri::Config,
    main_exists: bool,
) -> Result<Option<&WindowConfig>, &'static str> {
    if main_exists {
        return Ok(None);
    }
    main_window_config(config).map(Some)
}

#[cfg(target_os = "android")]
fn restore_main_window(
    app: &tauri::AppHandle,
    activity_id: i32,
) -> Result<(), Box<dyn std::error::Error>> {
    let main_exists = app.get_webview_window("main").is_some();
    let Some(main) = main_window_to_restore(app.config(), main_exists)? else {
        return Ok(());
    };

    // Chỉ gắn lại WebView. AppState và các worker vẫn thuộc lần setup đầu tiên.
    let mut builder = tauri::WebviewWindowBuilder::from_config(app, main)?.activity_id(activity_id);
    if let Some(startup) = commands::ui_prefs::startup_theme(
        &app.state::<AppState>().storage_layout.root,
    ) {
        builder = builder
            .background_color(startup.background_color())
            .initialization_script(startup.initialization_script());
    }
    builder.build()?;
    Ok(())
}

// Repo dùng ACL của Tauri cho plugin. Khi chưa có app manifest, lệnh ứng dụng
// cục bộ vẫn phải kiểm tra label tại đây trước khi vào generate_handler!.
fn restrict_legacy_ipc(
    handler: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool {
    move |invoke| {
        #[cfg(windows)]
        if !legacy::allows(invoke.message.webview_ref().label(), invoke.message.command()) {
            invoke.resolver.reject("Cửa sổ di trú chỉ được gửi tùy chọn giao diện");
            return true;
        }
        handler(invoke)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    let _single_instance_guard = match platform::win_single_instance::try_acquire_single_instance() {
        platform::win_single_instance::AcquireResult::Acquired(guard) => Some(guard),
        platform::win_single_instance::AcquireResult::AlreadyRunning => return,
        platform::win_single_instance::AcquireResult::Unavailable => None,
    };

    tauri::Builder::default()
        .plugin(ash_android_bridge::init_saf())
        .plugin(ash_android_bridge::init_key_sealer())
        .plugin(ash_android_bridge::init_media_capture())
        .plugin(ash_android_bridge::init_google_auth())
        .setup(|app| {
            let storage_layout = init_storage_layout(app.handle())?;
            #[cfg(windows)]
            let webview_directory = prepare_webview_directory(&storage_layout)?;
            let pdf_engine = Arc::new(
                PdfEngine::new_with_folio_cache(
                    None,
                    DEFAULT_TILE_CACHE_MAX_BYTES,
                    Some(storage_layout.db_dir.join(ash_core::library::FOLIO_CACHE_FILE)),
                )
                .map_err(|e| format!("initialize PdfEngine failed: {e}"))?,
            );
            let svg_renderer = Arc::new(
                AshSvgRenderer::new_with_bundled_arimo()
                    .map_err(|e| format!("initialize AshSvgRenderer failed: {e}"))?,
            );
            let media_cache = Arc::new(Mutex::new(MediaTileCache::new(
                DEFAULT_MEDIA_CACHE_MAX_BYTES,
            )));
            let db_manager = Arc::new(
                DbManager::initialize_from_layout(&storage_layout)
                    .map_err(|e| format!("initialize DbManager failed: {e}"))?,
            );
            let startup_now_ms = runtime::current_epoch_ms()?;
            let pinned_internal_backups = Arc::new(Mutex::new(HashSet::new()));
            let pending_restore = Arc::new(runtime::restore_runtime::PendingRestoreStore::new(
                &storage_layout.tmp_dir,
                Arc::clone(&pinned_internal_backups),
            ));
            let background_services = Arc::new(BackgroundServicesController::new(
                Arc::clone(&db_manager),
                Arc::clone(&pdf_engine),
                storage_layout.clone(),
                Arc::clone(&pinned_internal_backups),
            ));

            // Conditional startup (`5.2`, `6.3`, `T40`, `T55`): ONLY run Exam sweep, Sync init,
            // KnowledgeIndex rebuild, and background workers when store is `Ready`. When locked
            // (`RecoveryRequired` / `UnsupportedFutureSchema`), keep `conn = None` & empty index
            // while still mounting `AppState` and main window so Rescue UI stays usable.
            let initial_knowledge = if db_manager.is_ready() {
                commands::study::sessions::sweep_expired_exam_sessions_blocking(
                    &db_manager,
                    startup_now_ms,
                )
                .map_err(|e| format!("sweep expired exam sessions failed: {e}"))?;
                db_manager.with_conn(|conn| {
                    ash_core::db::ensure_sync_device_state(conn, startup_now_ms)
                        .map(|_| ())
                        .map_err(|e| e.to_string())
                })?;
                let rebuilt = db_manager.with_conn(|conn| {
                    KnowledgeIndex::rebuild_from_db(conn)
                        .map_err(|e| format!("initialize KnowledgeIndex failed: {e}"))
                })?;
                let _ = background_services.ensure_started_once(startup_now_ms);
                rebuilt
            } else {
                KnowledgeIndex::empty()
            };

            let knowledge_index = Arc::new(RwLock::new(initial_knowledge));
            let knowledge_refresh_lock = Arc::new(Mutex::new(()));
            let pdf_search_seq = Arc::new(AtomicU64::new(0));

            let platform = if cfg!(target_os = "android") {
                "android"
            } else {
                "windows"
            };

            if !app.manage(AppState {
                pdf_engine,
                svg_renderer,
                media_cache,
                db_manager,
                knowledge_index,
                knowledge_refresh_lock,
                background_services,
                pinned_internal_backups,
                pending_restore,
                pdf_search_seq,
                storage_layout,
                platform,
            }) {
                return Err("AppState already registered".into());
            }

            // Tauri tạo cửa sổ tự động trước setup. Chỉ cho WebView gọi IPC
            // khôi phục phiên sau khi đã xử lý bài hết giờ và đăng ký AppState.
            #[cfg(windows)]
            legacy::start(app.handle(), webview_directory)?;
            #[cfg(not(windows))]
            {
                let mut builder = tauri::WebviewWindowBuilder::from_config(
                    app.handle(),
                    main_window_config(app.config())?,
                )?;
                if let Some(startup) = commands::ui_prefs::startup_theme(
                    &app.state::<AppState>().storage_layout.root,
                ) {
                    builder = builder
                        .background_color(startup.background_color())
                        .initialization_script(startup.initialization_script());
                }
                builder.build()?;
            }
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("ashpdf", |ctx, request, responder| {
            #[cfg(windows)]
            if ctx.webview_label() == legacy::LABEL {
                responder.respond(protocols::text_response(http::StatusCode::FORBIDDEN, "forbidden"));
                return;
            }
            if request.method() == http::Method::OPTIONS {
                responder.respond(protocols::cors_preflight_response());
                return;
            }
            if request.method() != http::Method::GET {
                responder.respond(protocols::text_response(
                    http::StatusCode::METHOD_NOT_ALLOWED,
                    "method not allowed",
                ));
                return;
            }

            let state = ctx.app_handle().state::<AppState>();
            let engine = Arc::clone(&state.pdf_engine);
            let db_manager = Arc::clone(&state.db_manager);
            let layout = state.storage_layout.clone();
            let uri_path = request.uri().path().to_string();
            let query = request.uri().query().map(str::to_string);

            tauri::async_runtime::spawn_blocking(move || {
                let response = protocols::ashpdf::handle_ashpdf_request_with_db(
                    engine,
                    &layout,
                    Some(&db_manager),
                    &uri_path,
                    query.as_deref(),
                );
                responder.respond(response);
            });
        })
        .register_asynchronous_uri_scheme_protocol("ashmedia", |ctx, request, responder| {
            #[cfg(windows)]
            if ctx.webview_label() == legacy::LABEL {
                responder.respond(protocols::text_response(http::StatusCode::FORBIDDEN, "forbidden"));
                return;
            }
            if request.method() == http::Method::OPTIONS {
                responder.respond(protocols::cors_preflight_response());
                return;
            }
            if request.method() != http::Method::GET {
                responder.respond(protocols::text_response(
                    http::StatusCode::METHOD_NOT_ALLOWED,
                    "method not allowed",
                ));
                return;
            }

            let state = ctx.app_handle().state::<AppState>();
            let layout = state.storage_layout.clone();
            let renderer = Arc::clone(&state.svg_renderer);
            let cache = Arc::clone(&state.media_cache);
            let uri_path = request.uri().path().to_string();
            let query = request.uri().query().map(str::to_string);

            tauri::async_runtime::spawn_blocking(move || {
                let response = protocols::ashmedia::handle_ashmedia_request(
                    &layout,
                    &renderer,
                    &cache,
                    &uri_path,
                    query.as_deref(),
                );
                responder.respond(response);
            });
        })
        .invoke_handler(restrict_legacy_ipc(tauri::generate_handler![
            commands::window::set_system_bar_theme,
            commands::window::set_window_title,
            commands::ui_prefs::ui_prefs_get,
            commands::ui_prefs::ui_prefs_set,
            commands::ui_prefs::ui_prefs_reset,
            commands::diagnostics::spike_get_runtime_info,
            commands::library::legacy_pdf::spike_open_pdf_path,
            commands::library::legacy_pdf::spike_get_page_text_layout,
            commands::library::legacy_pdf::spike_get_pdf_metrics,
            commands::library::legacy_pdf::spike_close_book,
            commands::android::android_take_pending_saf_notice,
            commands::android::spike_pick_and_import_pdf,
            commands::diagnostics::spike_seal_unseal_self_check,
            commands::qbank::import::gmhs_builtin_qbank_info,
            commands::qbank::import::gmhs_import_builtin_qbank,
            commands::qbank::import::qbank_import_gmhs_zip,
            commands::qbank::import::qbank_pick_gmhs_zip_windows,
            commands::qbank::import::qbank_pick_and_import_gmhs_zip_android,
            commands::qbank::read::qbank_get_stats,
            commands::qbank::read::qbank_search_fts,
            commands::diagnostics::svg_render_self_check,
            commands::diagnostics::secret_sealer_self_check,
            commands::backup::backup_create_archive,
            commands::library::import::library_pick_pdf_file,
            commands::library::import::library_pick_pdf_files,
            commands::library::import::library_import_pdf_path,
            commands::library::import::library_import_pdf_paths,
            commands::library::import::library_pick_and_import_pdf_android,
            commands::library::import::library_pick_and_import_pdfs_android,
            commands::library::books::library_list_books,
            commands::library::books::library_get_book,
            commands::library::books::library_update_book_metadata,
            commands::library::books::library_delete_book,
            commands::library::reader::library_open_book,
            commands::library::reader::library_close_book,
            commands::library::reader::library_get_page_metrics_window,
            commands::library::reader::library_get_page_text_layout,
            commands::library::reader::library_get_toc,
            commands::library::reader::library_resolve_printed_page,
            commands::library::reader::library_prefetch_pages,
            commands::library::search::library_begin_book_search,
            commands::library::search::library_cancel_book_search,
            commands::library::search::library_search_book_batch,
            commands::library::cross_book::library_pdf_index_status,
            commands::library::cross_book::library_pdf_index_visibility,
            commands::library::cross_book::library_retry_pdf_index,
            commands::library::cross_book::library_search_pdf_pages,
            commands::library::cross_book::library_resolve_pdf_hit,
            commands::library::cross_book::library_preview_pdf_hit,
            commands::library::reader::library_get_reading_position,
            commands::library::reader::library_save_reading_position,
            commands::library::annotations::library_list_bookmarks,
            commands::library::annotations::library_create_bookmark,
            commands::library::annotations::library_update_bookmark,
            commands::library::annotations::library_delete_bookmark,
            commands::library::annotations::library_list_highlights,
            commands::library::annotations::library_create_highlight,
            commands::library::annotations::library_update_highlight,
            commands::library::annotations::library_delete_highlight,
            commands::library::annotations::library_suggest_term_tags,
            commands::library::reader::library_open_external_url,
            commands::knowledge::knowledge_get_stats,
            commands::knowledge::knowledge_scan_text,
            commands::knowledge::knowledge_lookup_term,
            commands::knowledge::knowledge_resolve_citation,
            commands::knowledge::knowledge_list_book_study_links,
            commands::qbank::preview::qbank_list_preview_questions,
            commands::qbank::preview::qbank_get_preview_question,
            commands::qbank::filters::qbank_get_filter_catalog,
            commands::qbank::filters::qbank_count_matching_questions,
            commands::study::sessions::study_list_sessions,
            commands::study::practice::practice_create_session,
            commands::study::practice::practice_cram_questions,
            commands::study::practice::practice_get_session,
            commands::study::practice::practice_apply,
            commands::study::sessions::study_create_session,
            commands::study::sessions::study_get_session_state,
            commands::study::sessions::study_observe_clock,
            commands::study::sessions::study_update_item_draft,
            commands::study::sessions::study_lock_exam_case_step,
            commands::study::sessions::study_submit_tutor_item,
            commands::study::sessions::study_pause_tutor_session,
            commands::study::sessions::study_resume_tutor_session,
            commands::study::sessions::study_finish_or_abandon_session,
            commands::study::srs::srs_override_review,
            commands::study::srs::srs_get_queue_counts,
            commands::flashcards::flashcard_list_decks,
            commands::flashcards::flashcard_create_deck,
            commands::flashcards::flashcard_update_deck,
            commands::flashcards::flashcard_delete_deck,
            commands::flashcards::flashcard_list_cards,
            commands::flashcards::flashcard_list_by_question,
            commands::flashcards::flashcard_counts_by_book_highlights,
            commands::flashcards::flashcard_counts_by_questions,
            commands::flashcards::flashcard_create_card,
            commands::flashcards::flashcard_update_card,
            commands::flashcards::flashcard_delete_card,
            commands::flashcards::flashcard_get_due_queue,
            commands::flashcards::flashcard_review_card,
            commands::flashcards::flashcard_set_suspended,
            commands::flashcards::flashcard_pick_image_file,
            commands::flashcards::flashcard_import_image_path,
            commands::flashcards::flashcard_import_image_bytes,
            commands::flashcards::flashcard_pick_image_android,
            commands::flashcards::flashcard_capture_image_android,
            commands::resources::resource_get,
            commands::resources::resource_list,
            commands::resources::resource_search,
            commands::resources::resource_validate,
            commands::resources::resource_sources,
            commands::resources::resource_save,
            commands::resources::resource_note,
            commands::resources::resource_pin,
            commands::resources::resource_schedule,
            commands::resources::resource_draft,
            commands::resources::resource_draft_get,
            commands::resources::resource_discard,
            commands::resources::resource_delete,
            commands::resources::resource_resolve_conflict,
            commands::resources::resource_calculate,
            commands::resources::osce_start,
            commands::resources::osce_resume,
            commands::resources::osce_step,
            commands::resources::osce_pause,
            commands::resources::osce_finish,
            commands::resources::osce_history,
            commands::resources::osce_rate,
            commands::studio::studio_report,
            commands::studio::studio_image,
            commands::studio::studio_save_image,
            commands::studio::studio_edit_image,
            commands::studio::studio_exam,
            commands::studio::studio_cram,
            commands::studio::studio_exam_missed_cards_cram,
            commands::studio::studio_card_action,
            commands::analytics::dashboard_get_snapshot,
            commands::backup::backup_list_verified,
            commands::backup::backup_run_daily_auto_check,
            commands::backup::backup_export_zip_dialog,
            commands::backup::backup_preflight_zip_dialog,
            commands::backup::backup_preflight_internal,
            commands::backup::backup_confirm_restore,
            commands::backup::backup_cancel_restore_preflight,
            commands::sync::sync_get_status,
            commands::sync::sync_export_local_zip,
            commands::sync::sync_import_local_zip,
            commands::sync::sync_google_sign_in,
            commands::sync::sync_google_cancel_sign_in,
            commands::sync::sync_google_sign_out,
            commands::sync::sync_google_run_now,
            commands::sync::sync_resume_after_restore,
            commands::sync::sync_reset_from_drive,
            commands::sync::sync_drive_list_books,
            commands::sync::sync_drive_upload_book,
            commands::sync::sync_drive_download_book,
        ]))
        .build(tauri::generate_context!())
        .expect("error building Anesthesia Study Hub")
        .run(|_app, _event| {
            #[cfg(target_os = "android")]
            match _event {
                tauri::RunEvent::ExitRequested { code: None, api, .. } => {
                    api.prevent_exit();
                    eprintln!("ExitRequested: đã chặn thoát khi hết cửa sổ Android");
                }
                tauri::RunEvent::ActivityRequested { activity_id, .. } => {
                    eprintln!("ActivityRequested: {activity_id}");
                    // Sau Back, cùng tiến trình có thể mở lại vào ngày UTC tiếp theo.
                    // Dùng lại khóa, danh sách bản ghim và kiểm tra ngày của lần khởi động.
                    let app = _app.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        if let (Some(state), Ok(now_ms)) =
                            (app.try_state::<AppState>(), runtime::current_epoch_ms())
                        {
                            runtime::background::run_daily_auto_backup_serialized(
                                &state.db_manager,
                                &state.storage_layout,
                                &state.pinned_internal_backups,
                                now_ms,
                            );
                        }
                    });
                    if let Err(error) = restore_main_window(_app, activity_id) {
                        eprintln!(
                            "Không thể tạo lại cửa sổ main cho Activity {activity_id}: {error}"
                        );
                    }
                }
                _ => {}
            }
        });
}

#[test]
fn reopening_checks_verified_auto_backups_at_the_utc_day_boundary() {
    use ash_core::backup::list_verified_backups;
    use runtime::background::run_daily_auto_backup_serialized;

    let tmp = tempfile::tempdir().unwrap();
    let layout = ash_storage::resolve_android_data_root(tmp.path()).unwrap();
    let db = DbManager::initialize_from_layout(&layout).unwrap();
    let pins = Mutex::new(HashSet::new());
    let check = |now_ms| {
        run_daily_auto_backup_serialized(&db, &layout, &pins, now_ms);
        list_verified_backups(&layout.backups_dir).unwrap()
    };
    let midnight = 20_000 * 86_400_000_i64;
    let today = check(midnight - 2_000);
    assert_eq!(today.len(), 1);
    assert_eq!(check(midnight - 1), today);
    let tomorrow = check(midnight);
    assert_eq!(tomorrow.len(), 2);
    assert_eq!(check(midnight + 1_000), tomorrow);
}

#[test]
fn contextual_picker_rejection_or_cancellation_allows_restore() {
    use ash_android_bridge::BridgeError;
    use commands::android::pick_pdf_with_lease;

    let tmp = tempfile::tempdir().unwrap();
    let layout = ash_storage::resolve_android_data_root(tmp.path()).unwrap();
    let db = Arc::new(DbManager::initialize_from_layout(&layout).unwrap());
    let gate = &db.activity_gate;
    tauri::async_runtime::block_on(async {
        for reason in ["ORIGIN_UNAVAILABLE", "activity_destroyed"] {
            let result = pick_pdf_with_lease(Arc::clone(&db), 1_000, async {
                assert_eq!(gate.try_acquire_restore_exclusive().unwrap_err(), "storage_busy");
                Err::<(), _>(BridgeError::InvokeFailed(reason.into()))
            }).await;
            assert!(result.unwrap_err().contains(reason));
            assert!(gate.try_acquire_restore_exclusive().is_ok());
        }

        let (started, waiting) = tokio::sync::oneshot::channel();
        let picker = pick_pdf_with_lease(Arc::clone(&db), 1_000, async {
            started.send(()).unwrap();
            std::future::pending::<Result<(), BridgeError>>().await
        });
        let task = tokio::spawn(picker);
        waiting.await.unwrap();
        assert_eq!(gate.try_acquire_restore_exclusive().unwrap_err(), "storage_busy");
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        assert!(gate.try_acquire_restore_exclusive().is_ok());
    });
}

#[test]
fn rejected_android_request_releases_writer_before_restore() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = ash_storage::resolve_android_data_root(tmp.path()).unwrap();
    let db = DbManager::initialize_from_layout(&layout).unwrap();
    let gate = &db.activity_gate;
    let request = |saf: bool, response: Result<(), String>| -> Result<(), String> {
        let _writer_lease = if saf {
            commands::android::check_native_pdf_writer_gate(&db, 1_000)?
        } else {
            gate.try_acquire_writer()?
        };
        assert_eq!(gate.try_acquire_restore_exclusive().unwrap_err(), "storage_busy");
        response?;
        Ok(())
    };
    for saf in [true, false] {
        let error = request(saf, Err("activity_destroyed".into())).unwrap_err();
        assert_eq!(error, "activity_destroyed");
        assert!(gate.try_acquire_restore_exclusive().is_ok());
    }
}

#[test]
fn main_webview_waits_for_setup() {
    let config: tauri::Config = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let main = main_window_config(&config).unwrap();
    assert!(
        !main.create,
        "main must not start IPC before AppState is managed"
    );
}

#[test]
fn restore_only_missing_main_by_label() {
    let mut config: tauri::Config =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let mut other = main_window_config(&config).unwrap().clone();
    other.label = "other".into();
    config.app.windows.insert(0, other);
    assert!(main_window_to_restore(&config, true).unwrap().is_none());
    let main = main_window_to_restore(&config, false).unwrap().unwrap();
    assert_eq!(main.label, "main");
    config.app.windows.retain(|window| window.label != "main");
    assert!(main_window_to_restore(&config, false).is_err());
}

#[cfg(test)]
pub(crate) mod test_support {
    use ash_core::library::{DEFAULT_TILE_CACHE_MAX_BYTES, PdfEngine};
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

    pub(crate) struct TestEngineGuard {
        _lock: MutexGuard<'static, ()>,
        pub(crate) engine: Arc<PdfEngine>,
    }

    pub(crate) fn acquire_test_pdf_engine() -> TestEngineGuard {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        static ENGINE: OnceLock<Arc<PdfEngine>> = OnceLock::new();
        let lock = LOCK
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let engine = Arc::clone(ENGINE.get_or_init(|| {
            let pdfium_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("vendor")
                .join("pdfium")
                .join("win-x64")
                .join("pdfium.dll");
            Arc::new(PdfEngine::new(Some(pdfium_path), DEFAULT_TILE_CACHE_MAX_BYTES).unwrap())
        }));
        let _ = engine.close_all_books();
        TestEngineGuard {
            _lock: lock,
            engine,
        }
    }

    pub(crate) fn build_single_page_pdf(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
        let objs = [
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".to_string(),
            "2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n".to_string(),
            "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
                .to_string(),
            "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n"
                .to_string(),
            format!(
                "5 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
                stream.len()
            ),
        ];

        let mut out = Vec::from(&b"%PDF-1.4\n"[..]);
        let mut offsets = Vec::with_capacity(objs.len());
        for obj in &objs {
            offsets.push(out.len());
            out.extend_from_slice(obj.as_bytes());
        }
        let xref_pos = out.len();
        out.extend_from_slice(format!("xref\n0 {}\n", objs.len() + 1).as_bytes());
        out.extend_from_slice(b"0000000000 65535 f \n");
        for off in offsets {
            out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n",
                objs.len() + 1
            )
            .as_bytes(),
        );
        out
    }
}

#[cfg(all(test, not(target_os = "android")))]
mod desktop_root_tests {
    use super::resolve_desktop_project_root_from;
    use ash_storage::{StorageError, resolve_windows_data_root};
    use std::path::PathBuf;

    #[cfg(windows)]
    #[test]
    fn webview_follows_each_portable_data_root_and_reuses_its_profile() {
        let tmp = tempfile::tempdir().unwrap();
        for name in ["Bản A", "Bản B"] {
            let project = tmp.path().join(name);
            std::fs::create_dir(&project).unwrap();
            let layout = resolve_windows_data_root(&project).unwrap();
            let dir = super::prepare_webview_directory(&layout).unwrap();
            assert_eq!(dir, project.join("data").join("webview"));
            assert!(dir.is_dir());
            assert_eq!(super::prepare_webview_directory(&layout).unwrap(), dir);
        }
    }

    #[cfg(windows)]
    #[test]
    fn invalid_webview_directory_blocks_startup_instead_of_falling_back() {
        for relative in ["webview", "webview/EBWebView"] {
            let tmp = tempfile::tempdir().unwrap();
            let layout = resolve_windows_data_root(tmp.path()).unwrap();
            let occupied = layout.root.join(relative);
            std::fs::create_dir_all(occupied.parent().unwrap()).unwrap();
            std::fs::write(occupied, b"occupied").unwrap();
            assert!(super::prepare_webview_directory(&layout).is_err());
        }
    }

    fn make_workspace_fixture() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ash_ws");
        std::fs::create_dir_all(ws.join("src-tauri")).unwrap();
        std::fs::write(ws.join("Cargo.toml"), "[workspace]\nmembers = []\n").unwrap();
        (tmp, ws)
    }

    #[test]
    fn resolves_workspace_root_when_launched_from_target_release_dir() {
        let (_tmp, ws) = make_workspace_fixture();
        let target_release = ws.join("target").join("release");
        std::fs::create_dir_all(&target_release).unwrap();
        let exe_path = target_release.join("ash-app.exe");
        std::fs::write(&exe_path, b"").unwrap();

        let root =
            resolve_desktop_project_root_from(&[], Some(&exe_path), Some(&target_release))
                .expect("should resolve workspace root");
        assert_eq!(root, ws);
        assert!(resolve_windows_data_root(&root).is_ok());
    }

    #[test]
    fn resolves_workspace_root_for_target_triple_and_src_tauri_target() {
        let (_tmp, ws) = make_workspace_fixture();

        let triple_dir = ws
            .join("target")
            .join("x86_64-pc-windows-msvc")
            .join("release");
        std::fs::create_dir_all(&triple_dir).unwrap();
        let triple_exe = triple_dir.join("ash-app.exe");
        std::fs::write(&triple_exe, b"").unwrap();

        let root_a = resolve_desktop_project_root_from(&[], Some(&triple_exe), Some(&triple_dir))
            .expect("should resolve workspace root from target triple dir");
        assert_eq!(root_a, ws);

        let inner_target = ws.join("src-tauri").join("target").join("release");
        std::fs::create_dir_all(&inner_target).unwrap();
        let inner_exe = inner_target.join("ash-app.exe");
        std::fs::write(&inner_exe, b"").unwrap();

        let root_b = resolve_desktop_project_root_from(&[], Some(&inner_exe), Some(&inner_target))
            .expect("should resolve workspace root from src-tauri/target/release");
        assert_eq!(root_b, ws);
    }

    #[test]
    fn explicit_flag_remains_fail_closed_for_target_dir() {
        let (_tmp, ws) = make_workspace_fixture();
        let target_release = ws.join("target").join("release");
        std::fs::create_dir_all(&target_release).unwrap();
        let exe_path = target_release.join("ash-app.exe");
        std::fs::write(&exe_path, b"").unwrap();

        let args = vec![
            "--ash-project-root".to_string(),
            target_release.display().to_string(),
        ];
        let resolved =
            resolve_desktop_project_root_from(&args, Some(&exe_path), Some(&target_release))
                .expect("explicit flag should be returned verbatim");
        assert_eq!(resolved, target_release);
        assert!(matches!(
            resolve_windows_data_root(&resolved).unwrap_err(),
            StorageError::ForbiddenRoot(_)
        ));

        let eq_args = vec![format!("--ash-project-root={}", target_release.display())];
        let eq_resolved =
            resolve_desktop_project_root_from(&eq_args, Some(&exe_path), Some(&target_release))
                .expect("explicit = flag should be returned verbatim");
        assert_eq!(eq_resolved, target_release);
        assert!(matches!(
            resolve_windows_data_root(&eq_resolved).unwrap_err(),
            StorageError::ForbiddenRoot(_)
        ));

        for invalid in [
            vec!["--ash-project-root".to_string()],
            vec!["--ash-project-root".to_string(), "   ".to_string()],
            vec!["--ash-project-root=".to_string()],
            vec![
                "--ash-project-root".to_string(),
                ws.display().to_string(),
                "--ash-project-root".to_string(),
                ws.display().to_string(),
            ],
        ] {
            assert!(
                resolve_desktop_project_root_from(&invalid, Some(&exe_path), Some(&ws)).is_err(),
                "expected invalid args {invalid:?} to fail"
            );
        }
    }

    #[test]
    fn config_file_beside_exe_takes_precedence_and_remains_fail_closed() {
        let (tmp, ws) = make_workspace_fixture();
        let target_release = ws.join("target").join("release");
        std::fs::create_dir_all(&target_release).unwrap();
        let exe_path = target_release.join("ash-app.exe");
        std::fs::write(&exe_path, b"").unwrap();
        let cfg_path = target_release.join("ash-project-root.txt");

        let custom_valid = tmp.path().join("custom_root");
        std::fs::create_dir_all(&custom_valid).unwrap();
        std::fs::write(&cfg_path, format!("  {}\n", custom_valid.display())).unwrap();

        let resolved_valid =
            resolve_desktop_project_root_from(&[], Some(&exe_path), Some(&target_release))
                .expect("valid config root should succeed");
        assert_eq!(resolved_valid, custom_valid);
        assert!(resolve_windows_data_root(&resolved_valid).is_ok());

        std::fs::write(&cfg_path, target_release.display().to_string()).unwrap();
        let resolved_bad =
            resolve_desktop_project_root_from(&[], Some(&exe_path), Some(&target_release))
                .expect("config path must be returned verbatim");
        assert_eq!(resolved_bad, target_release);
        assert!(matches!(
            resolve_windows_data_root(&resolved_bad).unwrap_err(),
            StorageError::ForbiddenRoot(_)
        ));

        std::fs::write(&cfg_path, "   \n").unwrap();
        assert!(
            resolve_desktop_project_root_from(&[], Some(&exe_path), Some(&target_release))
                .is_err()
        );
    }

    #[test]
    fn portable_exe_outside_target_uses_exe_dir_even_when_cwd_differs() {
        let tmp = tempfile::tempdir().unwrap();
        let portable_dir = tmp.path().join("portable");
        let other_dir = tmp.path().join("other");
        std::fs::create_dir_all(&portable_dir).unwrap();
        std::fs::create_dir_all(&other_dir).unwrap();
        let exe_path = portable_dir.join("ash-app.exe");
        std::fs::write(&exe_path, b"").unwrap();

        let resolved =
            resolve_desktop_project_root_from(&[], Some(&exe_path), Some(&other_dir)).unwrap();
        assert_eq!(resolved, portable_dir);
    }

    #[test]
    fn worktree_target_exe_still_rejected_by_ash_storage() {
        let (_tmp, ws) = make_workspace_fixture();
        std::fs::write(ws.join(".git"), "gitdir: ../.git/worktrees/wt\n").unwrap();
        let target_release = ws.join("target").join("release");
        std::fs::create_dir_all(&target_release).unwrap();
        let exe_path = target_release.join("ash-app.exe");
        std::fs::write(&exe_path, b"").unwrap();

        let root =
            resolve_desktop_project_root_from(&[], Some(&exe_path), Some(&target_release))
                .expect("should still resolve ws root before ash_storage check");
        assert_eq!(root, ws);
        assert!(matches!(
            resolve_windows_data_root(&root).unwrap_err(),
            StorageError::ForbiddenRoot(_)
        ));
    }

    #[test]
    fn ipc_registry_matches_phase1_contract() {
        let src = include_str!("lib.rs");
        let start = src
            .find("tauri::generate_handler![")
            .expect("generate_handler![] block must exist");
        let after = &src[start + "tauri::generate_handler![".len()..];
        let end = after.find("])").expect("generate_handler![] block must close");
        let body = &after[..end];

        let mut registered: Vec<String> = Vec::new();
        for raw_line in body.lines() {
            let trimmed = raw_line.trim().trim_end_matches(',');
            if trimmed.is_empty() || trimmed.starts_with("//") {
                continue;
            }
            let cmd_name = trimmed
                .rsplit("::")
                .next()
                .expect("command path has name")
                .to_string();
            assert!(
                !registered.contains(&cmd_name),
                "duplicate IPC command registered: {cmd_name}"
            );
            registered.push(cmd_name);
        }

        assert_eq!(
            registered.len(),
            155,
            "expected 146 Phase 1 commands, 3 UI prefs commands, set_window_title, android_take_pending_saf_notice, resource_pin, studio_exam_missed_cards_cram, flashcard_counts_by_questions, and knowledge_list_book_study_links"
        );
        let backup_count = registered.iter().filter(|n| n.starts_with("backup_")).count();
        let sync_count = registered.iter().filter(|n| n.starts_with("sync_")).count();
        assert_eq!(backup_count, 8, "expected 8 backup_* commands");
        assert_eq!(sync_count, 12, "expected 12 sync_* commands");

        for required in [
            "set_window_title",
            "android_take_pending_saf_notice",
            "resource_pin",
            "studio_exam_missed_cards_cram",
            "flashcard_counts_by_questions",
            "knowledge_list_book_study_links",
            "ui_prefs_get",
            "ui_prefs_set",
            "ui_prefs_reset",
            "backup_preflight_zip_dialog",
            "backup_preflight_internal",
            "backup_confirm_restore",
            "backup_cancel_restore_preflight",
        ] {
            assert!(
                registered.iter().any(|n| n == required),
                "missing IPC command {required}"
            );
        }
        for removed in ["backup_restore_archive", "backup_restore_zip_dialog"] {
            assert!(
                !registered.iter().any(|n| n == removed),
                "legacy unsafe command {removed} must be removed"
            );
        }
    }
}
