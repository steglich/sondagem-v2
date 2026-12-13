pub mod clock;
pub mod ingest;
pub mod monitor;
pub mod pairing;
pub mod protocol;
pub mod server;
pub mod state;
pub mod store;

use monitor::{Monitor, Status};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

type Estado<'a> = State<'a, Arc<Monitor>>;

#[tauri::command]
fn get_status(monitor: Estado) -> Status {
    monitor.status()
}

#[tauri::command]
fn get_pairing_code(monitor: Estado) -> String {
    monitor.pairing().codigo()
}

/// Cria um código novo. As conexões abertas caem e a interface é avisada pelo evento.
#[tauri::command]
fn regenerate_pairing_code(monitor: Estado) -> Result<String, String> {
    monitor.regenerar_codigo().map_err(|_| "Não foi possível gravar o novo código.".to_string())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_status, get_pairing_code, regenerate_pairing_code])
        .setup(|app| {
            let pasta = app.path().app_data_dir()?;
            let versao = app.package_info().version.to_string();
            let monitor = Arc::new(tauri::async_runtime::block_on(Monitor::iniciar(&pasta, &versao))?);

            // Repassa à interface cada mudança de conexão da extensão.
            let mut avisos = monitor.assinar();
            let app_handle = app.handle().clone();
            let para_o_evento = monitor.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    match avisos.recv().await {
                        Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                            let conectada = para_o_evento.status().extensao_conectada;
                            let _ = app_handle.emit("monitor://extension-status", serde_json::json!({ "conectada": conectada }));
                        }
                        Err(_) => break,
                    }
                }
            });
            app.manage(monitor);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo Sondagem");
}
