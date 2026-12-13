use serde::Serialize;

#[derive(Serialize)]
pub struct Status {
    pub versao: String,
}

#[tauri::command]
fn get_status(app: tauri::AppHandle) -> Status {
    Status { versao: app.package_info().version.to_string() }
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_status])
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo Sondagem");
}

#[cfg(test)]
mod tests {
    use super::Status;

    #[test]
    fn status_serializa_o_campo_versao() {
        let json = serde_json::to_value(Status { versao: "1.2.3".into() }).unwrap();
        assert_eq!(json, serde_json::json!({ "versao": "1.2.3" }));
    }
}
