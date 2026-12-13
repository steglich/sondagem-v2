//! Recuperação ao abrir e retenção de 30 dias, com relógio injetado (etapa 3.4).

use chrono::Duration;
use serde_json::{json, Value};
use sondagem_lib::clock::RelogioFixo;
use sondagem_lib::ingest::{Conexao, Ingest, Registro};
use sondagem_lib::monitor::Monitor;
use sondagem_lib::store::{SessionId, StatusSessao, Store};
use std::path::Path;
use std::sync::Arc;

struct Mudo;
impl Registro for Mudo {
    fn linha(&self, _: &str) {}
}

const T0: &str = "2026-12-13T14:00:00Z";

fn ingest(pasta: &Path, relogio: Arc<RelogioFixo>) -> Ingest {
    Ingest::novo(Store::abrir(pasta).unwrap(), relogio, Arc::new(Mudo))
}

fn json_de(r: &sondagem_lib::ingest::Resposta) -> Value {
    serde_json::from_str(&r.mensagens[0].to_json()).unwrap()
}

/// Abre uma sessão com `n` amostras (t = 0, 1 s, 2 s…) e, se pedido, encerra.
fn criar(ingest: &Ingest, n: u64, encerrar: bool) -> SessionId {
    let mut c = Conexao::default();
    let r = ingest.processar(&mut c, &json!({"type":"session.start","host":"a.com","urlPath":"/","label":"x",
        "config":{"priceSelector":"","wsUrlFilter":null,"sampleIntervalMs":1000}}).to_string());
    let id = SessionId::parse(json_de(&r)["sessionId"].as_str().unwrap()).unwrap();
    let eventos: Vec<Value> = (0..n).map(|i| json!({"type":"sample","t": i as f64 * 1000.0})).collect();
    ingest.processar(&mut c, &json!({"type":"batch","seq":1,"events":eventos}).to_string());
    if encerrar {
        ingest.processar(&mut c, r#"{"type":"session.stop","reason":"user"}"#);
    }
    id
}

fn existe(pasta: &Path, id: SessionId, sufixo: &str) -> bool {
    pasta.join(format!("{id}.{sufixo}")).exists()
}

#[test]
fn recuperacao_sessao_aberta_vira_interrupted_com_relatorio_dos_eventos_recebidos() {
    let dir = tempfile::tempdir().unwrap();
    let relogio = Arc::new(RelogioFixo::em(T0));
    let id = criar(&ingest(dir.path(), relogio.clone()), 30, false);
    // O aplicativo caiu no meio de uma linha.
    let arquivo = dir.path().join(format!("{id}.jsonl"));
    let mut texto = std::fs::read_to_string(&arquivo).unwrap();
    texto.push_str(r#"{"type":"sample","t":99"#);
    std::fs::write(&arquivo, texto).unwrap();

    // Um dia depois, o aplicativo volta a abrir.
    relogio.avancar(Duration::days(1));
    let novo = ingest(dir.path(), relogio.clone());
    assert!(novo.recuperar().is_empty());

    let meta = novo.store().ler_meta(id).unwrap();
    assert_eq!(meta.status, StatusSessao::Done);
    assert_eq!(meta.end_reason.as_deref(), Some("interrupted"));
    let rel = novo.store().ler_relatorio(id).unwrap();
    assert_eq!(rel["endReason"], "interrupted");
    assert_eq!(rel["eventCounts"]["sample"], 30);
    // A duração vem dos dados (29 s), não de "um dia depois".
    assert_eq!(rel["durationSec"], 29.0);
    assert_eq!(novo.sessoes_abertas(), 0);
}

#[test]
fn recuperacao_e_idempotente() {
    let dir = tempfile::tempdir().unwrap();
    let relogio = Arc::new(RelogioFixo::em(T0));
    let id = criar(&ingest(dir.path(), relogio.clone()), 3, false);
    let novo = ingest(dir.path(), relogio.clone());
    novo.recuperar();
    let primeira = novo.store().ler_relatorio(id).unwrap();
    relogio.avancar(Duration::hours(2));
    novo.recuperar();
    assert_eq!(novo.store().ler_relatorio(id).unwrap(), primeira);
}

#[test]
fn recuperacao_retencao_29_dias_fica_30_exatos_ficam_31_saem() {
    for (dias, horas_extra, deve_ficar) in [(29, 0, true), (30, 0, true), (30, 1, false), (31, 0, false)] {
        let dir = tempfile::tempdir().unwrap();
        let relogio = Arc::new(RelogioFixo::em(T0));
        let id = criar(&ingest(dir.path(), relogio.clone()), 2, true);
        relogio.avancar(Duration::days(dias) + Duration::hours(horas_extra));
        ingest(dir.path(), relogio.clone()).recuperar();
        for sufixo in ["jsonl", "meta.json", "report.json"] {
            assert_eq!(existe(dir.path(), id, sufixo), deve_ficar, "{dias} dias + {horas_extra} h, {sufixo}");
        }
    }
}

#[test]
fn recuperacao_sessao_aberta_antiga_vira_interrupted_e_nao_e_apagada() {
    let dir = tempfile::tempdir().unwrap();
    let relogio = Arc::new(RelogioFixo::em(T0));
    let id = criar(&ingest(dir.path(), relogio.clone()), 5, false);
    relogio.avancar(Duration::days(40));
    let novo = ingest(dir.path(), relogio.clone());
    novo.recuperar();
    // Foi encerrada agora (40 dias depois), então ainda tem 30 dias de retenção pela frente.
    assert!(existe(dir.path(), id, "report.json"));
    assert_eq!(novo.store().ler_meta(id).unwrap().end_reason.as_deref(), Some("interrupted"));
    relogio.avancar(Duration::days(29));
    novo.recuperar();
    assert!(existe(dir.path(), id, "meta.json"));
    relogio.avancar(Duration::days(2));
    novo.recuperar();
    assert!(!existe(dir.path(), id, "meta.json"));
}

#[test]
fn recuperacao_meta_corrompido_nao_impede_as_outras_nem_a_abertura() {
    let dir = tempfile::tempdir().unwrap();
    let relogio = Arc::new(RelogioFixo::em(T0));
    let boa = criar(&ingest(dir.path(), relogio.clone()), 4, false);
    let ruim = criar(&ingest(dir.path(), relogio.clone()), 4, false);
    std::fs::write(dir.path().join(format!("{ruim}.meta.json")), "{ corrompido").unwrap();
    let novo = ingest(dir.path(), relogio.clone());
    novo.recuperar();
    assert_eq!(novo.store().ler_meta(boa).unwrap().status, StatusSessao::Done);
}

#[test]
fn recuperacao_sessao_sem_eventos_gera_relatorio_vazio() {
    let dir = tempfile::tempdir().unwrap();
    let relogio = Arc::new(RelogioFixo::em(T0));
    let id = criar(&ingest(dir.path(), relogio.clone()), 0, false);
    let novo = ingest(dir.path(), relogio);
    novo.recuperar();
    let rel = novo.store().ler_relatorio(id).unwrap();
    assert_eq!(rel["eventCounts"]["sample"], 0);
    assert_eq!(rel["durationSec"], 0.0);
}

#[tokio::test]
async fn recuperacao_acontece_ao_iniciar_o_monitor() {
    let dir = tempfile::tempdir().unwrap();
    let relogio = Arc::new(RelogioFixo::em(T0));
    let id = criar(&ingest(&dir.path().join("monitor"), relogio.clone()), 7, false);
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let porta = l.local_addr().unwrap().port();
    drop(l);
    std::fs::write(dir.path().join("settings.json"), format!(r#"{{ "porta": {porta} }}"#)).unwrap();
    let monitor = Monitor::iniciar_com(dir.path(), "1.0.0", relogio, Arc::new(Mudo)).await.unwrap();
    let meta = monitor.ingest().store().ler_meta(id).unwrap();
    assert_eq!(meta.status, StatusSessao::Done);
    assert_eq!(meta.end_reason.as_deref(), Some("interrupted"));
    assert!(monitor.status().avisos.is_empty());
}
