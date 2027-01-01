mod llm_server;
mod model_download;
mod oauth;
mod secrets;
mod sync_files;

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent, Wry};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

/// Size and position only: a window hidden to the tray at quit must still open next time.
const WINDOW_STATE: StateFlags = StateFlags::all().difference(StateFlags::VISIBLE);

/// Whether the window close button hides to the tray. The frontend owns the
/// persisted setting and pushes it here on startup and on change.
struct CloseToTray(AtomicBool);

#[tauri::command]
fn set_close_to_tray(state: tauri::State<CloseToTray>, enabled: bool) {
    state.0.store(enabled, Ordering::Relaxed);
}

/// The tray menu's reminder check. The frontend owns this setting too, and pushes it here the same way.
struct RemindersItem(CheckMenuItem<Wry>);

#[tauri::command]
fn set_tray_reminders(state: tauri::State<RemindersItem>, enabled: bool) -> Result<(), String> {
    state.0.set_checked(enabled).map_err(|e| e.to_string())
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so a second launch exits before touching the sync files or the llama-server port.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(WINDOW_STATE)
                .build(),
        )
        // A small rotating log in the app's log folder, so a problem on someone's PC can be read afterwards.
        .plugin(
            tauri_plugin_log::Builder::new()
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir { file_name: None },
                ))
                .level(log::LevelFilter::Info)
                .max_file_size(1_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .build(),
        )
        // Updates: signed installers from GitHub Releases (see tauri.conf.json plugins.updater).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // The frontend registers the shortcut; showing the window happens here
        // because a hidden webview may not run JS until it is visible again.
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        show_main(app);
                    }
                })
                .build(),
        )
        .manage(CloseToTray(AtomicBool::new(true)))
        .manage(llm_server::LlmServer::default())
        .manage(model_download::Download::default())
        .manage(oauth::Redirect::default())
        .invoke_handler(tauri::generate_handler![
            set_close_to_tray,
            set_tray_reminders,
            sync_files::sync_default_dir,
            sync_files::sync_list,
            sync_files::sync_stamp,
            sync_files::sync_read,
            sync_files::sync_write,
            sync_files::sync_append,
            sync_files::save_text_file,
            llm_server::llm_start,
            llm_server::llm_stop,
            llm_server::llm_running,
            llm_server::model_delete,
            model_download::model_status,
            model_download::model_download,
            model_download::model_download_cancel,
            oauth::oauth_listen,
            oauth::oauth_wait,
            oauth::oauth_cancel,
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete,
        ])
        // The window starts hidden (tauri.conf.json): shown before its page is there, it is white for half a second
        // at every start, whatever the theme. The first frame still takes a moment after that, so the window gets
        // the theme's colour first. This comes for a page that failed to load, too; that one has no colour.
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let app = webview.app_handle().clone();
                let _ = webview.eval_with_callback(
                    "getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()",
                    move |answer| {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.set_background_color(serde_json::from_str::<Color>(&answer).ok());
                            let _ = window.show();
                        }
                    },
                );
            }
        })
        .setup(|app| {
            if llm_server::remove_old_models(app.handle()) {
                app.state::<model_download::Download>().mark_replaced();
            }
            let open = MenuItem::with_id(app, "open", "열기", true, None::<&str>)?;
            let add = MenuItem::with_id(app, "add", "일정 추가", true, None::<&str>)?;
            let reminders = CheckMenuItem::with_id(app, "reminders", "일정 알림 받기", true, false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            let (above, below) = (PredefinedMenuItem::separator(app)?, PredefinedMenuItem::separator(app)?);
            let menu = Menu::with_items(app, &[&open, &add, &above, &reminders, &below, &quit])?;

            app.manage(RemindersItem(reminders));

            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("malplan")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main(app),
                    "add" => {
                        show_main(app);
                        let _ = app.emit("tray-add", ());
                    }
                    // The frontend changes the setting and pushes back what it now is.
                    "reminders" => {
                        let _ = app.emit("tray-reminders", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<CloseToTray>().0.load(Ordering::Relaxed) {
                    api.prevent_close();
                    // The app usually lives in the tray until Windows shuts down, which may never
                    // run the exit hook: keep the size and position from this moment.
                    let _ = window.app_handle().save_window_state(WINDOW_STATE);
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Never leave llama-server running after the app is gone.
            if let RunEvent::Exit = event {
                llm_server::stop(app);
            }
        });
}
