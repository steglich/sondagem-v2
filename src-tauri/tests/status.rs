//! Estado do monitoramento exposto a `get_status`: porta, conexão e avisos (etapa 2.4).

use sondagem_lib::monitor::Monitor;
use std::net::TcpListener;

#[tokio::test]
async fn porta_ocupada_vira_aviso_e_nao_derruba_o_aplicativo() {
    let dir = tempfile::tempdir().unwrap();
    // Outro programa ocupa uma porta livre qualquer (nunca a 47823).
    let ocupante = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let porta = ocupante.local_addr().unwrap().port();
    std::fs::write(dir.path().join("settings.json"), format!(r#"{{ "porta": {porta} }}"#)).unwrap();

    let monitor = Monitor::iniciar(dir.path(), "1.2.3").await.expect("o aplicativo não pode falhar");
    let status = monitor.status();
    assert!(!status.escutando);
    assert!(!status.extensao_conectada);
    assert_eq!(status.porta, porta);
    assert_eq!(status.versao, "1.2.3");
    let aviso = status.avisos.iter().find(|a| a.codigo == "porta_ocupada").expect("faltou o aviso");
    assert!(aviso.mensagem.contains(&porta.to_string()), "o aviso deve citar a porta: {}", aviso.mensagem);
    assert!(aviso.mensagem.contains("settings.json"), "o aviso deve dizer onde trocar: {}", aviso.mensagem);
    assert!(aviso.mensagem.contains("porta"));
    // O pareamento continua funcionando mesmo sem servidor.
    assert_eq!(monitor.pairing().codigo().len(), 9);
}

#[tokio::test]
async fn porta_livre_do_settings_sobe_o_servidor_sem_avisos() {
    let dir = tempfile::tempdir().unwrap();
    let livre = {
        let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        l.local_addr().unwrap().port()
    };
    std::fs::write(dir.path().join("settings.json"), format!(r#"{{ "porta": {livre} }}"#)).unwrap();
    let monitor = Monitor::iniciar(dir.path(), "1.0.0").await.unwrap();
    let status = monitor.status();
    assert!(status.escutando);
    assert_eq!(status.porta, livre);
    assert_eq!(monitor.porta_efetiva(), Some(livre));
    assert!(status.avisos.is_empty());
}

#[tokio::test]
async fn configuracao_invalida_usa_a_porta_padrao_e_avisa() {
    // Só confere o aviso e a porta escolhida; a 47823 pode estar ocupada na máquina.
    for conteudo in ["não é json", r#"{ "porta": 80 }"#, r#"{ "porta": "x" }"#, r#"{ "porta": 70000 }"#] {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("settings.json"), conteudo).unwrap();
        let monitor = Monitor::iniciar(dir.path(), "1.0.0").await.unwrap();
        let status = monitor.status();
        assert_eq!(status.porta, 47823, "{conteudo}");
        assert!(status.avisos.iter().any(|a| a.codigo == "configuracao_invalida"), "{conteudo}");
    }
}

#[tokio::test]
async fn sem_settings_usa_a_porta_padrao_sem_aviso_de_configuracao() {
    let dir = tempfile::tempdir().unwrap();
    let monitor = Monitor::iniciar(dir.path(), "1.0.0").await.unwrap();
    let status = monitor.status();
    assert_eq!(status.porta, 47823);
    assert!(!status.avisos.iter().any(|a| a.codigo == "configuracao_invalida"));
}
