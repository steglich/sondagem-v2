// Os comandos acessíveis pela interface são declarados aqui e liberados um a um em
// `capabilities/default.json`. Sem este manifesto, o Tauri liberaria todos (design D13).
const COMANDOS: &[&str] = &["get_status", "get_pairing_code", "regenerate_pairing_code"];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMANDOS)),
    )
    .expect("falha ao gerar o manifesto do aplicativo");
}
